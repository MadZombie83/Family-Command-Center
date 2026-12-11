import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import qrcode from 'qrcode-generator';

test('native scanner decodes real server, invitation and TV QR pixels without changing or accepting their secrets', (t) => {
  const jar = path.resolve('.temp/android-deps/core-3.5.4.jar');
  const bin = path.resolve('.tools/jdk17/bin');
  if (!existsSync(jar) || !existsSync(path.join(bin, 'javac'))) { t.skip('Build Android once to prepare its pinned decoder and JDK.'); return; }
  assert.equal(createHash('sha256').update(readFileSync(jar)).digest('hex'), '71de5d89341b5fcf5dd89da7f44e84d825d0e084cdf3ec77c9abe26b0f0ceb13');
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-qr-decoder-'));
  const token = 'a'.repeat(43);
  const links = [
    'http://192.168.40.164:8123/connect',
    'https://fcc.example.org/household-invite#' + token,
    'https://fcc.example.org/device-approve#' + token,
  ];
  const args: string[] = [];
  links.forEach((value, index) => {
    const qr = qrcode(0, 'M'); qr.addData(value); qr.make();
    const width = (qr.getModuleCount() + 8) * 5;
    const pixels = Buffer.alloc(width * width, 255);
    for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) {
      const row = Math.floor(y / 5) - 4, col = Math.floor(x / 5) - 4;
      if (row >= 0 && col >= 0 && row < qr.getModuleCount() && col < qr.getModuleCount() && qr.isDark(row, col)) pixels[y * width + x] = 0;
    }
    const file = path.join(dir, index + '.y'); writeFileSync(file, pixels);
    args.push(file, String(width), value);
  });
  writeFileSync(path.join(dir, 'ScannerTest.java'), `
    import com.familycommandcenter.app.*; import java.nio.file.*;
    public class ScannerTest { public static void main(String[] args) throws Exception {
      for (int i=0;i<args.length;i+=3) {
        byte[] pixels=Files.readAllBytes(Paths.get(args[i]));int n=Integer.parseInt(args[i+1]);
        String result=QrDecoder.decode(pixels,n,n,false);
        if (!args[i+2].equals(result) || ConnectionLink.parse(result)==null) throw new AssertionError("QR round trip");
        byte[] rotated=new byte[pixels.length];
        for(int y=0;y<n;y++)for(int x=0;x<n;x++)rotated[x*n+(n-y-1)]=pixels[y*n+x];
        if(!args[i+2].equals(QrDecoder.decode(rotated,n,n,false)))throw new AssertionError("rotated camera frame");
      }
      if(QrDecoder.decode(new byte[1],1280,720,false)!=null)throw new AssertionError("short frame");
      if(QrDecoder.decode(new byte[400],20,20,false)!=null)throw new AssertionError("empty frame");
    }}
  `);
  const source = 'android/src/com/familycommandcenter/app/';
  const result = spawnSync(path.join(bin, 'javac'), ['-cp', jar, '-d', dir, source + 'ServerAddress.java', source + 'ConnectionLink.java', source + 'QrDecoder.java', path.join(dir, 'ScannerTest.java')], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const checked = spawnSync(path.join(bin, 'java'), ['-cp', [dir, jar].join(path.delimiter), 'ScannerTest', ...args], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr);
});
