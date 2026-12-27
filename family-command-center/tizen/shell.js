/* TV shell: finds the household server, then hands over to the full app in TV mode. */
(function () {
  'use strict';

  var STORAGE_KEY = 'fcc.server';
  var HANDOFF_KEY = 'fcc.handedOff';
  var SCRIPT_TIMEOUT_MS = 4000;

  var elements = {
    connecting: document.getElementById('connecting'),
    connectingDetail: document.getElementById('connecting-detail'),
    setup: document.getElementById('setup'),
    offline: document.getElementById('offline'),
    offlineDetail: document.getElementById('offline-detail'),
    offlineError: document.getElementById('offline-error'),
    input: document.getElementById('server'),
    connect: document.getElementById('connect'),
    cancel: document.getElementById('cancel'),
    retry: document.getElementById('retry'),
    change: document.getElementById('change'),
    error: document.getElementById('error'),
    serverLabel: document.getElementById('server-label')
  };

  function normalise(value) {
    var text = String(value || '').trim();
    if (!text) return '';
    if (!/^https?:\/\//i.test(text)) text = 'http://' + text;
    text = text.replace(/\/+$/, '');
    try {
      var url = new URL(text);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.username || url.password) return '';
      return url.origin;
    } catch (err) {
      return '';
    }
  }

  function stored() {
    try {
      return normalise(localStorage.getItem(STORAGE_KEY) || window.FCC_DEFAULT_SERVER || '');
    } catch (err) {
      return normalise(window.FCC_DEFAULT_SERVER || '');
    }
  }

  function remember(server) {
    try {
      localStorage.setItem(STORAGE_KEY, server);
    } catch (err) {
      /* private mode: the address simply is not remembered */
    }
  }

  function show(card) {
    ['connecting', 'setup', 'offline'].forEach(function (name) {
      elements[name].classList.toggle('is-hidden', name !== card);
    });
  }

  function focusFirst(cardId) {
    var card = document.getElementById(cardId);
    var target = card && card.querySelector('input, button');
    if (target) target.focus();
  }

  function setupVisible() {
    return !elements.setup.classList.contains('is-hidden');
  }

  function probe(server) {
    return new Promise(function (resolve) {
      var settled = false;
      var finish = function (result) {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      var request = new XMLHttpRequest();
      request.open('GET', server + '/api/health', true);
      request.timeout = SCRIPT_TIMEOUT_MS;
      request.onload = function () {
        if (request.status === 200) {
          var body = {};
          try {
            body = JSON.parse(request.responseText);
          } catch (err) {
            body = {};
          }
          finish({ ok: true, body: body });
        } else {
          finish({ ok: false, reason: 'The server answered with HTTP ' + request.status + '.' });
        }
      };
      request.onerror = function () {
        finish({ ok: false, reason: 'No response from that address.' });
      };
      request.ontimeout = function () {
        finish({ ok: false, reason: 'The server did not answer in time.' });
      };
      try {
        request.send();
      } catch (err) {
        finish({ ok: false, reason: 'That address could not be opened.' });
      }
    });
  }

  /*
   * The launcher name and icon live in config.xml and cannot be changed without
   * repackaging, but the shell's own welcome screen can follow the household
   * brand. It is cached so the splash appears immediately on later launches.
   */
  var BRAND_KEY = 'fcc.brand';

  function readBrand() {
    try {
      return JSON.parse(localStorage.getItem(BRAND_KEY) || 'null');
    } catch (err) {
      return null;
    }
  }

  function paintBrand(brand) {
    if (!brand || !brand.appName) return;
    var name = document.getElementById('brand-name');
    var tagline = document.getElementById('brand-tagline');
    var mark = document.querySelector('.brand__mark');
    document.title = brand.appName;
    if (name) name.textContent = brand.appName;
    if (tagline && brand.tagline) tagline.textContent = brand.tagline;
    if (mark && brand.logo) {
      mark.classList.add('brand__mark--image');
      mark.textContent = '';
      var image = document.createElement('img');
      image.src = brand.logo;
      image.alt = '';
      mark.appendChild(image);
    }
  }

  function fetchBrand(server) {
    return new Promise(function (resolve) {
      var request = new XMLHttpRequest();
      request.open('GET', server + '/api/branding', true);
      request.timeout = 900;
      request.onload = function () {
        var brand = null;
        if (request.status === 200) {
          try {
            brand = JSON.parse(request.responseText).branding || null;
          } catch (err) {
            brand = null;
          }
        }
        resolve(brand);
      };
      request.onerror = request.ontimeout = function () {
        resolve(null);
      };
      try {
        request.send();
      } catch (err) {
        resolve(null);
      }
    });
  }

  /*
   * A widget update can clear local storage. A television's hardware ID does
   * not change, so the hosted app gets a stable screen key derived from it and
   * keeps the same TV row after an update. If no ID is available, the hosted
   * app falls back to its own random key.
   */
  function stableScreenKey() {
    var raw = '';
    try {
      if (window.webapis && window.webapis.productinfo && typeof window.webapis.productinfo.getDuid === 'function') {
        raw = String(window.webapis.productinfo.getDuid() || '');
      }
    } catch (err) {
      raw = '';
    }
    if (!raw) {
      try {
        if (window.tizen && window.tizen.systeminfo && typeof window.tizen.systeminfo.getCapability === 'function') {
          raw = String(window.tizen.systeminfo.getCapability('http://tizen.org/system/tizenid') || '');
        }
      } catch (err) {
        raw = '';
      }
    }
    raw = raw.replace(/[^A-Za-z0-9._:-]/g, '');
    if (raw.length < 4) return '';
    var a = 0x811c9dc5;
    var b = 0x9e3779b9;
    for (var i = 0; i < raw.length; i += 1) {
      var code = raw.charCodeAt(i);
      a = Math.imul(a ^ code, 0x01000193) >>> 0;
      b = Math.imul(b ^ code, 0x85ebca6b) >>> 0;
    }
    var hex = function (value) {
      return ('00000000' + value.toString(16)).slice(-8);
    };
    return 'tvd-' + hex(a) + hex(b);
  }

  function open(server) {
    remember(server);
    if (elements.serverLabel) elements.serverLabel.textContent = server;
    // Show the last known brand straight away, then refresh it from the server.
    paintBrand(readBrand());
    fetchBrand(server).then(function (brand) {
      if (brand) {
        try {
          localStorage.setItem(BRAND_KEY, JSON.stringify({ appName: brand.appName, tagline: brand.tagline, logo: brand.logo }));
        } catch (err) {
          /* the shell still works without the cache */
        }
        paintBrand(brand);
      }
      // Keep the connection screen in history so Back can recover from an
      // unreachable hosted page or return to choose another server.
      // The app cannot use Tizen APIs, so Exit sends it back to this document.
      // The handoff flag and the #app entry make that return recognisable even
      // when the launcher is reloaded instead of restored from the cache.
      try {
        sessionStorage.setItem(HANDOFF_KEY, '1');
      } catch (err) {
        /* private mode: the hash alone still identifies the return */
      }
      window.history.replaceState(null, '', '#app');
      var target = server + '/?tv=1&shell=tizen&shellUrl=' + encodeURIComponent(location.href.split('#')[0]);
      var screenKey = stableScreenKey();
      if (screenKey) target += '&screenKey=' + encodeURIComponent(screenKey);
      window.location.assign(target);
    });
  }

  function attempt(server, options) {
    var quieter = options && options.quieter;
    if (!server) {
      show('setup');
      focusFirst('setup');
      elements.input.value = '';
      return;
    }
    show('connecting');
    elements.connectingDetail.textContent = 'Looking for ' + server + '…';
    probe(server).then(function (result) {
      if (result.ok) {
        open(server);
        return;
      }
      show('offline');
      elements.offlineDetail.textContent = result.reason + ' Check that the server computer is awake and on the same network.';
      elements.offlineError.textContent = quieter ? '' : '';
      focusFirst('offline');
    });
  }

  function exitApp() {
    try {
      if (window.tizen && tizen.application) {
        tizen.application.getCurrentApplication().exit();
        return;
      }
    } catch (err) {
      /* fall through */
    }
    window.close();
  }

  /*
   * A Tizen virtual keyboard can leave focus inside the address field, and the
   * television's default spatial navigation does not reliably reach the buttons
   * below it. Handle the d-pad ourselves so Connect and Cancel are always
   * reachable without a mouse or hardware keyboard.
   */
  document.addEventListener('keydown', function (event) {
    var active = document.activeElement;
    var isBack = event.keyCode === 10009 || event.keyCode === 27 ||
      event.key === 'Escape' || event.key === 'GoBack';

    if (isBack) {
      event.preventDefault();
      if (setupVisible()) {
        // Close the keyboard first; a second Back can leave the screen.
        if (active === elements.input) {
          elements.input.blur();
          elements.connect.focus();
          return;
        }
        if (stored()) {
          attempt(stored(), { quieter: true });
          return;
        }
      }
      exitApp();
      return;
    }

    if (!setupVisible()) return;

    if (event.keyCode === 40 || event.key === 'ArrowDown') {
      event.preventDefault();
      if (active === elements.input) {
        elements.input.blur();
        elements.connect.focus();
      } else if (active === elements.connect) {
        elements.cancel.focus();
      } else {
        elements.connect.focus();
      }
    } else if (event.keyCode === 38 || event.key === 'ArrowUp') {
      event.preventDefault();
      if (active === elements.cancel) {
        elements.connect.focus();
      } else if (active === elements.connect) {
        elements.input.focus();
      }
    } else if (event.keyCode === 39 || event.key === 'ArrowRight') {
      if (active === elements.connect) {
        event.preventDefault();
        elements.cancel.focus();
      }
    } else if (event.keyCode === 37 || event.key === 'ArrowLeft') {
      if (active === elements.cancel) {
        event.preventDefault();
        elements.connect.focus();
      }
    } else if (event.keyCode === 13 || event.key === 'Enter') {
      if (active === elements.connect || active === elements.cancel) {
        event.preventDefault();
        active.click();
      }
    }
  });

  elements.connect.addEventListener('click', function () {
    var server = normalise(elements.input.value);
    if (!server) {
      elements.error.textContent = 'Enter the address shown on the server computer.';
      elements.input.focus();
      return;
    }
    elements.error.textContent = '';
    attempt(server);
  });

  elements.cancel.addEventListener('click', function () {
    if (stored()) attempt(stored(), { quieter: true });
    else exitApp();
  });

  elements.retry.addEventListener('click', function () {
    attempt(stored());
  });

  elements.change.addEventListener('click', function () {
    show('setup');
    elements.input.value = stored();
    focusFirst('setup');
  });

  elements.input.addEventListener('keydown', function (event) {
    if (event.keyCode === 13) {
      event.preventDefault();
      elements.connect.click();
    }
  });

  /*
   * Exit asked for from the hosted app: it can navigate back here (Tizen only
   * exposes its APIs to packaged pages) but cannot close the application, so
   * the launcher does it. This covers a cached restore and a full reload alike.
   */
  function returnedFromApp() {
    if (window.location.hash !== '#app') return false;
    try {
      return sessionStorage.getItem(HANDOFF_KEY) === '1';
    } catch (err) {
      return true;
    }
  }

  function closeFromApp() {
    try {
      sessionStorage.removeItem(HANDOFF_KEY);
    } catch (err) {
      /* ignore */
    }
    if (elements.connectingDetail) elements.connectingDetail.textContent = 'Closing the app…';
    show('connecting');
    exitApp();
  }

  if (returnedFromApp()) {
    if (elements.serverLabel) elements.serverLabel.textContent = stored() || '';
    closeFromApp();
    return;
  }

  paintBrand(readBrand());

  var server = stored();
  if (elements.serverLabel) elements.serverLabel.textContent = server || 'No server configured yet';
  function restoreSetup() {
    if (window.location.hash !== '#server-setup') return false;
    show('setup');
    elements.input.value = stored();
    focusFirst('setup');
    return true;
  }
  if (!restoreSetup()) attempt(server);
  window.addEventListener('pageshow', function (event) {
    // Restored from the app's exit request (or the TV's Return key): the
    // application is closing, so terminate it instead of reconnecting.
    if (event.persisted) {
      closeFromApp();
      return;
    }
    restoreSetup();
  });
  window.addEventListener('popstate', function () {
    if (returnedFromApp()) closeFromApp();
  });

  // Register the remote's number keys and colour keys. Samsung does not deliver
  // the numeric buttons to a web app until they are registered; a Smart Remote
  // without numbers simply skips them and uses the on-screen keypad instead.
  try {
    if (window.tizen && tizen.tvinputdevice) {
      for (var digit = 0; digit <= 9; digit += 1) {
        try { tizen.tvinputdevice.registerKey(String(digit)); } catch (err) { /* one unsupported key must not stop the rest */ }
      }
      tizen.tvinputdevice.registerKey('ColorF0Red');
      tizen.tvinputdevice.registerKey('ColorF3Blue');
      tizen.tvinputdevice.registerKey('MediaPlayPause');
    }
  } catch (err) {
    /* not running on a TV */
  }
})();
