/* Pemeriksaan versi harian Absensi 1486.
   Fingerprint HTML index produksi: tanpa API/serverless tambahan.
   Pemeriksaan hanya saat pertama dibuka pada tanggal lokal, lalu saat kembali ke tab
   jika pemeriksaan hari itu belum berhasil. */
(function () {
  'use strict';

  var KEY_DAY = 'abs1486:daily-version-check-day';
  var KEY_HASH = 'abs1486:daily-version-check-hash';
  var KEY_PENDING = 'abs1486:daily-version-check-pending';
  var running = false;

  function todayLocal() {
    var d = new Date();
    return d.getFullYear() + '-' +
      String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function hashText(text) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
        .then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) {
            return b.toString(16).padStart(2, '0');
          }).join('');
        });
    }
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Promise.resolve('fnv-' + (h >>> 0).toString(16));
  }

  function fingerprint(html, day) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var urls = [];
    Array.prototype.forEach.call(doc.querySelectorAll('script[src],link[rel="stylesheet"][href]'), function (el) {
      var raw = el.getAttribute('src') || el.getAttribute('href');
      if (!raw) return;
      try {
        var url = new URL(raw, location.origin);
        if (url.origin === location.origin) urls.push(url.href);
      } catch (_) {}
    });
    urls = Array.from(new Set(urls)).sort();

    return Promise.all([hashText(html)].concat(urls.map(function (url) {
      return fetch(url, {
        method: 'HEAD',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Cache-Control': 'no-cache' }
      }).then(function (response) {
        if (!response.ok) throw new Error('Asset versi tidak dapat diperiksa');
        var etag = response.headers.get('etag');
        var modified = response.headers.get('last-modified');
        var length = response.headers.get('content-length');
        if (etag) return url + '|etag:' + etag;
        if (modified || length) return url + '|meta:' + (modified || '') + ':' + (length || '');
        return fetch(url, { cache: 'no-store', credentials: 'same-origin' })
          .then(function (asset) {
            if (!asset.ok) throw new Error('Asset versi tidak dapat dibaca');
            return asset.text();
          }).then(function (body) {
            return hashText(body).then(function (hash) { return url + '|hash:' + hash; });
          });
      });
    }))).then(function (parts) {
      return hashText(parts.join('\\n'));
    });
  }

  function pageBusy() {
    var el = document.activeElement;
    if (el && el !== document.body &&
        (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return true;

    var loader = document.getElementById('ld');
    if (loader && getComputedStyle(loader).display !== 'none' &&
        getComputedStyle(loader).visibility !== 'hidden' &&
        getComputedStyle(loader).opacity !== '0') return true;

    var modal = document.querySelector('.mb');
    if (modal) {
      var modals = document.querySelectorAll('.mb');
      for (var i = 0; i < modals.length; i++) {
        var style = getComputedStyle(modals[i]);
        if (style.display !== 'none' && style.visibility !== 'hidden' &&
            style.opacity !== '0' && modals[i].getBoundingClientRect().width > 0) return true;
      }
    }
    return false;
  }

  function reloadWhenSafe(hash, day) {
    if (pageBusy()) {
      // Jangan reload di tengah pengisian atau dialog. Simpan versi yang menunggu.
      localStorage.setItem(KEY_PENDING, JSON.stringify({ hash: hash, day: day }));
      return;
    }
    localStorage.setItem(KEY_HASH, hash);
    localStorage.removeItem(KEY_PENDING);
    location.reload();
  }

  function processPending() {
    try {
      var raw = localStorage.getItem(KEY_PENDING);
      if (!raw || pageBusy()) return;
      var pending = JSON.parse(raw);
      if (!pending || !pending.hash || pending.day !== todayLocal()) {
        localStorage.removeItem(KEY_PENDING);
        return;
      }
      reloadWhenSafe(pending.hash, pending.day);
    } catch (_) {}
  }

  function checkDaily() {
    if (running) return;
    try {
      var day = todayLocal();
      if (localStorage.getItem(KEY_DAY) === day) {
        processPending();
        return;
      }
      running = true;
      fetch('/index.html?daily-version-check=' + encodeURIComponent(day), {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Cache-Control': 'no-cache' }
      }).then(function (response) {
        if (!response.ok) throw new Error('Pemeriksaan versi gagal');
        return response.text();
      }).then(function (html) { return fingerprint(html, day); }).then(function (hash) {
        var oldHash = localStorage.getItem(KEY_HASH);
        localStorage.setItem(KEY_DAY, day);
        if (!oldHash) {
          // Penggunaan pertama: simpan baseline tanpa reload yang tidak perlu.
          localStorage.setItem(KEY_HASH, hash);
        } else if (oldHash !== hash) {
          reloadWhenSafe(hash, day);
        } else {
          localStorage.setItem(KEY_HASH, hash);
          localStorage.removeItem(KEY_PENDING);
        }
      }).catch(function () {
        // Jika offline/gagal, jangan menandai hari ini; coba lagi saat tab dibuka kembali.
      }).finally(function () {
        running = false;
      });
    } catch (_) {
      running = false;
    }
  }

  checkDaily();
  window.addEventListener('focus', checkDaily);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') checkDaily();
  });
  // Jika pemeriksaan menemukan versi baru saat dialog/form aktif, coba setelah fokus
  // berpindah; pemeriksaan tidak akan memaksa reload di tengah pekerjaan.
  document.addEventListener('focusout', function () {
    window.setTimeout(processPending, 250);
  });
})();
