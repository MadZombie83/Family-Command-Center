import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import { extractRecipes, recipeText } from '../server/services/recipe-import.js';
import { fetchPublicResource, isPublicAddress, publicRecipeUrl, resolvePublicDestination, type PublicFetchDependencies } from '../server/lib/public-fetch.js';

const source = 'https://recipes.example.org/pancakes';
const page = (data: unknown) => '<!doctype html><script type="application/ld+json">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>';

test('JSON-LD imports handle single recipes, graphs, nested sections and multiple candidates without inventing missing fields', () => {
  const first = extractRecipes(page({
    '@context': 'https://schema.org', '@type': 'Recipe',
    name: 'Pancakes &amp; berries', description: '<p>A family breakfast.</p><script>bad()</script>',
    recipeIngredient: ['1½ cups flour', '2 eggs'], recipeInstructions: [
      { '@type': 'HowToSection', name: 'Make batter', itemListElement: [
        { '@type': 'HowToStep', text: '<p>Mix &amp; whisk.</p>' },
        { '@type': 'HowToStep', text: 'Cook until golden.' },
      ] },
    ], recipeYield: ['4 servings'], prepTime: 'PT10M', cookTime: 'PT15M',
    image: { '@type': 'ImageObject', url: '/photo.jpg' }, author: { name: 'Test Cook' },
  }), source);
  assert.equal(first.drafts[0].title, 'Pancakes & berries');
  assert.equal(first.drafts[0].description, 'A family breakfast.');
  assert.deepEqual(first.drafts[0].ingredients, [
    { name: '1½ cups flour', quantity: '', unit: '' }, { name: '2 eggs', quantity: '', unit: '' },
  ]);
  assert.deepEqual(first.drafts[0].instructions, ['Mix & whisk.', 'Cook until golden.']);
  assert.equal(first.drafts[0].prepMinutes, 10);
  assert.equal(first.drafts[0].cookMinutes, 15);
  assert.equal(first.drafts[0].servings, '4 servings');
  assert.equal(first.drafts[0].sourceAttribution, 'Test Cook');
  assert.equal(first.drafts[0].sourceUrl, source);
  assert.equal(first.drafts[0].photo, null, 'external photos are imported only after explicit review');
  assert.equal(first.imageUrls[0], 'https://recipes.example.org/photo.jpg');

  const graph = extractRecipes(page({ '@graph': [
    { '@type': 'WebPage', name: 'Ignore me' },
    { '@type': ['Recipe', 'CreativeWork'], name: 'Soup', recipeInstructions: 'Simmer.' },
  ] }), source);
  assert.equal(graph.drafts.length, 1);
  assert.equal(graph.drafts[0].title, 'Soup');
  assert.deepEqual(graph.drafts[0].ingredients, []);
  assert.equal(graph.drafts[0].servings, '');
  assert.equal(graph.drafts[0].cookMinutes, null);
  assert.ok(graph.warnings.some((warning) => warning.includes('Ingredient data is missing')));

  const multiple = extractRecipes(page([
    { '@type': 'Recipe', name: 'First' }, { '@type': 'https://schema.org/Recipe', name: 'Second' },
  ]), source);
  assert.equal(multiple.drafts.length, 2);
  assert.deepEqual(new Set(multiple.drafts.map((draft) => draft.title)), new Set(['First', 'Second']));
});

test('failed or malformed extraction preserves the source and scripts remain inert', () => {
  const result = extractRecipes('<script>throw new Error("never run")</script><script type="application/ld+json">{bad}</script>', source);
  assert.equal(result.drafts.length, 1);
  assert.equal(result.drafts[0].sourceUrl, source);
  assert.equal(result.drafts[0].title, '');
  assert.ok(result.warnings.some((warning) => warning.includes('No supported Recipe JSON-LD')));
  const badPhoto = extractRecipes(page({ '@type': 'Recipe', name: 'Soup', image: 'http://127.0.0.1/private.png' }), source);
  assert.equal(badPhoto.imageUrls[0], null);
});

test('URL and address validation blocks alternate localhost forms, private networks, metadata and reserved addresses', async () => {
  for (const value of [
    'file:///etc/passwd', 'ftp://example.org/recipe', 'https://user:pass@example.org/recipe',
    'http://localhost/recipe', 'http://LOCALHOST./', 'http://2130706433/', 'http://0177.0.0.1/',
    'http://0x7f000001/', 'http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data',
    'http://100.100.100.200/', 'http://168.63.129.16/', 'http://192.168.2.1/',
    'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[fd00::1]/',
    'https://example.org:8123/recipe', 'https://kitchen.local/recipe',
  ]) assert.throws(() => publicRecipeUrl(value), value);
  for (const value of ['0.0.0.0', '172.16.0.5', '198.18.0.1', '224.0.0.1', '2001:db8::1', '2002:7f00:1::']) {
    assert.equal(isPublicAddress(value), false, value);
  }
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  await assert.rejects(resolvePublicDestination(new URL(source), async () => [
    { address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 },
  ]));
});

interface MockResponse { status?: number; headers?: Record<string, string | undefined>; body?: string | Buffer; }
function transport(responses: MockResponse[], inspect?: (url: URL, options: RequestOptions) => void): PublicFetchDependencies['request'] {
  return (url, options, callback) => {
    inspect?.(url, options);
    const req = new EventEmitter() as ClientRequest;
    req.end = (() => {
      queueMicrotask(() => {
        const configured = responses.shift();
        assert.ok(configured, 'unexpected additional request');
        const stream = new PassThrough();
        const response = stream as unknown as IncomingMessage;
        response.statusCode = configured.status ?? 200;
        response.headers = configured.headers ?? { 'content-type': 'text/html' };
        callback(response);
        stream.end(configured.body ?? '<html></html>');
      });
      return req;
    }) as ClientRequest['end'];
    return req;
  };
}

test('fetch pins the approved DNS address, strips credentials, and rechecks redirects', async () => {
  const visited: string[] = [];
  const fetched = await fetchPublicResource(source, 'page', {
    lookup: async (hostname) => { visited.push(hostname); return [{ address: '8.8.8.8', family: 4 }]; },
    request: transport([
      { status: 302, headers: { location: 'https://cdn.example.org/recipe' } },
      { body: '<html>recipe</html>' },
    ], (_url, options) => {
      assert.equal(options.family, 4);
      assert.equal(options.agent, false);
      assert.equal((options.headers as Record<string, string>).cookie, undefined);
      assert.equal((options.headers as Record<string, string>).authorization, undefined);
      const lookup = options.lookup as Function;
      lookup('a-rebound-name', {}, (error: unknown, address: string) => {
        assert.equal(error, null);
        assert.equal(address, '8.8.8.8');
      });
    }),
  });
  assert.deepEqual(visited, ['recipes.example.org', 'cdn.example.org']);
  assert.equal(fetched.url, 'https://cdn.example.org/recipe');
  assert.equal(fetched.body.toString(), '<html>recipe</html>');
  for (const destination of ['http://127.0.0.1/admin', 'https://private.example.org/recipe', 'http://cdn.example.org/recipe']) {
    await assert.rejects(fetchPublicResource(source, 'page', {
      lookup: async (hostname) => [{ address: hostname === 'private.example.org' ? '10.0.0.1' : '8.8.8.8', family: 4 }],
      request: transport([{ status: 302, headers: { location: destination } }]),
    }));
  }
});

test('fetch rejects unsupported content, excessive bodies, redirect loops and stalled DNS', async () => {
  const lookup = async () => [{ address: '8.8.8.8', family: 4 }];
  for (const response of [
    { headers: { 'content-type': 'application/json' }, body: '{}' },
    { headers: { 'content-type': 'text/html', 'content-length': '99999999' } },
    { body: Buffer.alloc(2 * 1024 * 1024 + 1) },
    { status: 403, body: 'restricted' },
    { headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' } },
  ]) await assert.rejects(fetchPublicResource(source, 'page', { lookup, request: transport([response]) }));
  await assert.rejects(fetchPublicResource(source, 'page', {
    lookup, request: transport(Array.from({ length: 5 }, () => ({ status: 302, headers: { location: source } }))),
  }));
  const hold = setTimeout(() => undefined, 100);
  try {
    await assert.rejects(fetchPublicResource(source, 'page', {
      timeoutMs: 15, lookup: () => new Promise(() => undefined),
    }));
  } finally { clearTimeout(hold); }
});

test('malformed script markup and deeply nested fields stay bounded and preserve manual fallback', () => {
  const malformed = '<script type="application/ld+json">'.repeat(12000);
  const result = extractRecipes(malformed, source);
  assert.equal(result.drafts[0].sourceUrl, source);
  assert.equal(result.drafts[0].title, '');
  assert.equal(recipeText('<script>'.repeat(20000)), '');
  const unicode = extractRecipes('İ household' + page({ '@type': 'Recipe', name: 'İstanbul soup' }), source);
  assert.equal(unicode.drafts[0].title, 'İstanbul soup');
  let nested: unknown = ['flour'];
  for (let depth = 0; depth < 100; depth += 1) nested = [nested];
  const deep = extractRecipes(page({ '@type': 'Recipe', name: 'Deep', recipeIngredient: nested }), source);
  assert.deepEqual(deep.drafts[0].ingredients, []);
});
