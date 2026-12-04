/* FunnelBD — checkout interactions (vanilla JS, no framework).
 * Live totals, quantity stepper, AJAX submit, thank-you swap, sticky bar. */
(function () {
  'use strict';

  var DATA = window.__FUNNEL__ || {};
  var offers = DATA.offers || [];
  var zones = DATA.zones || [];
  var freeDelivery = DATA.freeDelivery || { enabled: false, threshold: 0, allFree: false };

  var state = {
    offerId: DATA.defaultOfferId || (offers[0] && offers[0].id) || '',
    zoneId: DATA.defaultZoneId || (zones[0] && zones[0].id) || '',
    qty: 1,
    discount: 0,
    orderSubmitted: false,
  };

  // ── Bengali numeral formatting (matches the design aesthetic) ──
  var BN = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  function toBn(n) {
    return String(n).replace(/\d/g, function (d) { return BN[+d]; });
  }
  function money(n) { return toBn(n) + '৳'; }

  function findOffer(id) { for (var i = 0; i < offers.length; i++) if (offers[i].id === id) return offers[i]; return null; }
  function findZone(id) { for (var i = 0; i < zones.length; i++) if (zones[i].id === id) return zones[i]; return null; }

  // ── Core: recompute + reflect totals everywhere ──
  function recompute() {
    var offer = findOffer(state.offerId);
    var zone = findZone(state.zoneId);
    var subtotal = offer ? offer.price * state.qty : 0;

    var delivery = zone ? zone.charge : 0;
    var freeApplied = false;
    if (freeDelivery.allFree) { delivery = 0; freeApplied = true; }
    else if (freeDelivery.enabled && subtotal >= (freeDelivery.threshold || 0)) { delivery = 0; freeApplied = true; }
    // "Refusing a free-delivery parcel costs ৳X" note above the order button.
    var returnNote = document.getElementById('freeReturnNote');
    if (returnNote) returnNote.hidden = !freeApplied;

    var discount = state.discount || 0;
    var total = Math.max(0, subtotal + delivery - discount);

    setText('sumSubtotal', money(subtotal));
    setText('reviewSubtotalMirror', money(subtotal));
    setText('sumDelivery', delivery === 0 ? 'ফ্রি' : money(delivery));
    setText('sumTotal', money(total));
    setText('btnTotal', money(total));
    setText('stickyTotal', money(total));

    // Discount row & alert in checkout review
    var discountRow = document.getElementById('reviewDiscountRow');
    if (discountRow) {
      discountRow.style.display = discount > 0 ? '' : 'none';
      setText('sumDiscount', money(discount));
    }
    var discAlert = document.getElementById('discountAppliedAlert');
    if (discAlert) {
      discAlert.style.display = discount > 0 ? 'flex' : 'none';
    }

    // Khaleshaat order review table synchronization
    if (offer) {
      setText('reviewProdName', offer.title);
      setText('reviewProdQty', '× ' + toBn(state.qty));
      var reviewImg = document.getElementById('reviewProdImg');
      var reviewSrc = offer.image || (DATA.productImages && DATA.productImages[0]);
      if (reviewImg && reviewSrc) {
        // This thumbnail is ~48px — use the 240px variant when available and
        // fall back to the full image if that variant does not exist.
        var thumb = /\.webp$/i.test(reviewSrc) ? reviewSrc.replace(/\.webp$/i, '-240.webp') : reviewSrc;
        reviewImg.onerror = function () { this.onerror = null; this.src = reviewSrc; };
        reviewImg.src = thumb;
      }
    }
    updateReviewVariants();
  }

  function updateReviewVariants() {
    var sizeEl = document.getElementById('f_size') || document.querySelector('[name=size]') || document.querySelector('[name=billing_shoes_size]');
    var colorEl = document.getElementById('f_color') || document.querySelector('[name=color]') || document.querySelector('[name=billing_color]');
    var sizeVal = sizeEl ? (sizeEl.value || '').trim() : '';
    var colorVal = colorEl ? (colorEl.value || '').trim() : '';

    var parts = [];
    if (sizeVal) parts.push('সাইজ: ' + sizeVal);
    if (colorVal) parts.push('কালার: ' + colorVal);

    var wrap = document.getElementById('reviewVariantWrap');
    var textEl = document.getElementById('reviewVariantText');
    if (wrap && textEl) {
      if (parts.length > 0) {
        textEl.textContent = parts.join(' · ');
        wrap.style.display = 'block';
      } else {
        wrap.style.display = 'none';
      }
    }
  }

  function setText(id, text) { var el = document.getElementById(id); if (el) el.textContent = text; }

  // ── Offer selection ──
  function selectOffer(id) {
    state.offerId = id;
    document.querySelectorAll('.offer-card').forEach(function (card) {
      var on = card.getAttribute('data-offer-id') === id;
      card.classList.toggle('selected', on);
      card.classList.toggle('wcf-selected-product', on);
      var radio = card.querySelector('input[type=radio]');
      if (radio) radio.checked = on;
    });
    recompute();
    // AddToCart no longer fires on offer selection — the tracker fires it only
    // when the customer types their phone number (see tracker.js).
  }

  function selectZone(id) {
    state.zoneId = id;
    document.querySelectorAll('.zone-row').forEach(function (row) {
      var on = row.getAttribute('data-zone-id') === id;
      row.classList.toggle('selected', on);
      row.classList.toggle('wcf-selected-shipping', on);
      var radio = row.querySelector('input[type=radio]');
      if (radio) radio.checked = on;
    });
    recompute();
  }

  // ── Wire up events ──
  function init() {
    document.querySelectorAll('.offer-card').forEach(function (card) {
      card.addEventListener('click', function () { selectOffer(card.getAttribute('data-offer-id')); });
    });
    document.querySelectorAll('.zone-row').forEach(function (row) {
      row.addEventListener('click', function () { selectZone(row.getAttribute('data-zone-id')); });
    });

    document.querySelectorAll('.qty-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var step = parseInt(btn.getAttribute('data-step'), 10) || 0;
        state.qty = Math.max(1, state.qty + step);
        var input = document.getElementById('qty');
        if (input) input.value = toBn(state.qty);
        recompute();
      });
    });

    // Smooth scroll to checkout.
    document.querySelectorAll('.js-scroll-checkout').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        var target = document.getElementById('checkout');
        if (target) target.scrollIntoView({ behavior: 'smooth' });
      });
    });

    var form = document.getElementById('orderForm');
    if (form) {
      form.addEventListener('submit', onSubmit);
      form.addEventListener('change', updateReviewVariants);
      form.addEventListener('input', updateReviewVariants);
      wireDraftCapture(form);
    }

    // Hide sticky bar once checkout is on screen.
    var checkout = document.getElementById('checkout');
    var sticky = document.getElementById('stickyBar');
    if (checkout && sticky && 'IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        sticky.classList.toggle('hidden', entries[0].isIntersecting);
      }, { threshold: 0.15 }).observe(checkout);
    }

    wireGallery();
    wireMedia();
    wireCountdowns();
    wireExitIntentModal();

    var qtyInput = document.getElementById('qty');
    if (qtyInput) qtyInput.value = toBn(state.qty);
    recompute();
  }

  // ── Background sound + hero video sound ──
  // Browsers refuse to play sound before the visitor interacts with the page,
  // so the background track starts on the first tap / click / key press, at
  // the volume the admin chose. The floating button mutes/unmutes it (the
  // choice is remembered for this visit). Hero videos autoplay muted; the
  // "sound on" button unmutes them at the admin's video volume.
  var bgAudio = null;
  function pauseBgAudio() { if (bgAudio) bgAudio.pause(); }
  window.fkPauseBgAudio = pauseBgAudio;

  function wireMedia() {
    bgAudio = document.getElementById('fk-bg-audio');
    var toggle = document.getElementById('fk-sound-toggle');
    var muted = false;
    try { muted = sessionStorage.getItem('fk_sound_muted') === '1'; } catch (e) {}

    function setUi(on) {
      if (!toggle) return;
      toggle.classList.toggle('is-on', on);
      toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    function playBg() {
      if (!bgAudio || muted) return;
      bgAudio.volume = Math.max(0, Math.min(1, (parseInt(bgAudio.getAttribute('data-volume'), 10) || 0) / 100));
      var p = bgAudio.play();
      if (p && p.then) p.then(function () { setUi(true); }).catch(function () { setUi(false); });
      else setUi(true);
    }
    if (bgAudio) {
      setUi(false);
      var events = ['pointerdown', 'touchstart', 'keydown'];
      var first = function (e) {
        // A first tap on the sound button itself is handled by its click handler.
        if (toggle && e && e.target && toggle.contains(e.target)) return;
        events.forEach(function (ev) { document.removeEventListener(ev, first, true); });
        playBg();
      };
      events.forEach(function (ev) { document.addEventListener(ev, first, { capture: true, passive: true }); });
      playBg(); // works where the browser allows it; otherwise waits for the first tap
      if (toggle) {
        toggle.addEventListener('click', function (e) {
          e.stopPropagation();
          muted = !bgAudio.paused;
          try { sessionStorage.setItem('fk_sound_muted', muted ? '1' : '0'); } catch (err) {}
          if (muted) { bgAudio.pause(); setUi(false); } else { playBg(); }
        });
      }
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) bgAudio.pause();
        else if (!muted && toggle && toggle.classList.contains('is-on')) playBg();
      });
    }

    document.querySelectorAll('.fk-hv-video').forEach(function (box) {
      var v = box.querySelector('video');
      var btn = box.querySelector('.fk-hv-unmute');
      if (!v || !btn) return;
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (v.muted) {
          v.muted = false;
          v.volume = Math.max(0, Math.min(1, (parseInt(v.getAttribute('data-volume'), 10) || 0) / 100));
          v.play().catch(function () {});
          pauseBgAudio(); // one sound at a time
          btn.textContent = '🔊 সাউন্ড বন্ধ করুন';
        } else {
          v.muted = true;
          btn.textContent = '🔇 সাউন্ড চালু করুন';
        }
      });
    });
  }

  // ── Page-builder countdown blocks: per-visitor timer (kept across reloads) ──
  function wireCountdowns() {
    document.querySelectorAll('[data-fkb-countdown]').forEach(function (box, i) {
      var mins = parseInt(box.getAttribute('data-fkb-countdown'), 10) || 30;
      var key = 'fkb_cd_' + location.pathname + '_' + i + '_' + mins;
      var end = 0;
      try { end = parseInt(localStorage.getItem(key), 10) || 0; } catch (e) {}
      if (!end || end < Date.now() - 6 * 3600 * 1000) {
        end = Date.now() + mins * 60 * 1000;
        try { localStorage.setItem(key, String(end)); } catch (e) {}
      }
      var h = box.querySelector('[data-h]'), m = box.querySelector('[data-m]'), s = box.querySelector('[data-s]');
      var endEl = box.querySelector('.fkb-cd-end');
      var pad = function (n) { return toBn(n < 10 ? '0' + n : String(n)); };
      function tick() {
        var left = Math.max(0, Math.floor((end - Date.now()) / 1000));
        if (h) h.textContent = pad(Math.floor(left / 3600));
        if (m) m.textContent = pad(Math.floor((left % 3600) / 60));
        if (s) s.textContent = pad(left % 60);
        if (!left) {
          clearInterval(timer);
          if (endEl && box.getAttribute('data-end')) { endEl.textContent = box.getAttribute('data-end'); endEl.hidden = false; }
        }
      }
      var timer = setInterval(tick, 1000);
      tick();
    });
  }

  // ── Gallery: thumbnails + prev/next arrows switch the main image ──
  function wireGallery() {
    var mains = document.querySelectorAll('.gmain');
    var thumbs = document.querySelectorAll('.gthumb');
    if (mains.length < 2) return;
    var cur = 0;
    function show(idx) {
      cur = (idx + mains.length) % mains.length;
      mains.forEach(function (m, i) { m.classList.toggle('active', i === cur); });
      thumbs.forEach(function (t, i) { t.classList.toggle('active', i === cur); });
    }
    var prev = document.querySelector('.gnav.prev');
    var next = document.querySelector('.gnav.next');

    // Autoplay: next slide every 3.5s; pauses while the visitor hovers/touches
    // the gallery or the tab is hidden, and restarts after a manual change.
    var wrap = document.getElementById('gallery');
    var auto = !wrap || wrap.getAttribute('data-autoplay') !== '0';
    var timer = null;
    var paused = false;
    function stop() { clearInterval(timer); timer = null; }
    function start() {
      stop();
      if (!auto || paused || document.hidden) return;
      timer = setInterval(function () { show(cur + 1); }, 3500);
    }
    function manual(idx) { show(idx); start(); }

    thumbs.forEach(function (t) {
      t.addEventListener('click', function () { manual(parseInt(t.getAttribute('data-idx'), 10) || 0); });
    });
    if (prev) prev.addEventListener('click', function () { manual(cur - 1); });
    if (next) next.addEventListener('click', function () { manual(cur + 1); });

    // Swipe on touch screens.
    var frame = document.querySelector('.gallery-main');
    var x0 = null;
    if (frame) {
      frame.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; paused = true; stop(); }, { passive: true });
      frame.addEventListener('touchend', function (e) {
        if (x0 != null) {
          var dx = e.changedTouches[0].clientX - x0;
          if (Math.abs(dx) > 40) show(cur + (dx < 0 ? 1 : -1));
        }
        x0 = null; paused = false; start();
      }, { passive: true });
    }
    if (wrap) {
      wrap.addEventListener('mouseenter', function () { paused = true; stop(); });
      wrap.addEventListener('mouseleave', function () { paused = false; start(); });
    }
    document.addEventListener('visibilitychange', start);
    start();
  }

  // ── Incomplete-order capture: debounced draft POST as the user types ──
  var draftSent = false;
  function wireDraftCapture(form) {
    var timer = null;
    function sendDraft() {
      var fields = collectFields();
      var hasContent = Object.keys(fields).some(function (k) { return String(fields[k] || '').trim() !== ''; });
      if (!hasContent) return;
      draftSent = true;
      try {
        fetch('/api/checkout/draft', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({ offerId: state.offerId, fields: fields }),
        }).catch(function () {});
      } catch (e) {}
    }
    // Debounce 2s after typing; also flush on blur so we don't lose a phone.
    form.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(sendDraft, 2000);
    });
    form.addEventListener('blur', function () { clearTimeout(timer); sendDraft(); }, true);
  }

  // ── Collect all dynamic form field values ──
  function collectFields() {
    var fields = {};
    document.querySelectorAll('#orderForm .field').forEach(function (wrap) {
      var name = wrap.getAttribute('data-field');
      if (!name) return;
      var checkbox = wrap.querySelector('input[type=checkbox]');
      var radio = wrap.querySelector('input[type=radio]:checked');
      var other = wrap.querySelector('input:not([type=radio]):not([type=checkbox]), textarea, select');
      if (checkbox) fields[name] = checkbox.checked ? '1' : '';
      else if (radio) fields[name] = radio.value;
      else if (other) fields[name] = other.value;
    });
    return fields;
  }

  function clearErrors() {
    document.querySelectorAll('.field-error').forEach(function (p) { p.textContent = ''; });
    var msg = document.getElementById('formMessage');
    if (msg) { msg.textContent = ''; msg.className = 'form-message'; }
  }

  function showErrors(errors) {
    Object.keys(errors || {}).forEach(function (key) {
      var p = document.querySelector('[data-error-for="' + key + '"]');
      if (p) p.textContent = errors[key];
    });
  }

  function message(text, kind) {
    var msg = document.getElementById('formMessage');
    if (!msg) return;
    msg.textContent = text;
    msg.className = 'form-message ' + (kind || '');
  }

  // ── Read first-party tracking cookies (populated in Phase 2). ──
  function readTracking() {
    function ck(name) {
      var m = document.cookie.match('(?:^|; )' + name + '=([^;]*)');
      return m ? decodeURIComponent(m[1]) : '';
    }
    return {
      fbp: ck('_fbp'),
      fbc: ck('_fbc'),
      fbclid: ck('fbd_fbclid'),
      gclid: ck('fbd_gclid'),
      ttclid: ck('fbd_ttclid'),
      ttp: ck('_ttp') || ck('fbd_ttp'),
      wbraid: ck('fbd_wbraid'),
      gbraid: ck('fbd_gbraid'),
      campaignId: ck('fbd_campaign_id'),
      adId: ck('fbd_ad_id'),
      adsetId: ck('fbd_adset_id'),
      gaClientId: (window.fbdGaClientId && window.fbdGaClientId()) || '',
      utm: {
        source: ck('fbd_utm_source'),
        medium: ck('fbd_utm_medium'),
        campaign: ck('fbd_utm_campaign'),
        content: ck('fbd_utm_content'),
        term: ck('fbd_utm_term'),
        id: ck('fbd_utm_id'),
      },
    };
  }

  // Anti-fake hint: when the shopper first touched the form (a person takes
  // a while to type name/phone/address; a bot fills it instantly).
  function markFormStart(e) {
    if (state.formStart || !e.target || !e.target.closest || !e.target.closest('#orderForm')) return;
    state.formStart = Date.now();
  }
  document.addEventListener('focusin', markFormStart, true);
  document.addEventListener('input', markFormStart, true);

  // ── Device fingerprint (fake-order protection) ──
  // deviceId: a random id kept on this device (cookie + localStorage).
  // fpBrowser: canvas + browser traits → same browser even in incognito or
  //   after clearing cookies. fpDevice: screen, GPU, cores, timezone, OS →
  //   the same phone across browsers (the server pairs it with the network).
  // Only hashes leave the browser; nothing personal is read.
  function hash53(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return ('00000000' + (h2 >>> 0).toString(16)).slice(-8) + ('00000000' + (h1 >>> 0).toString(16)).slice(-8);
  }
  function deviceIdOf() {
    var KEY = 'sc_did', id = '';
    try { id = localStorage.getItem(KEY) || ''; } catch (e) {}
    if (!/^[a-f0-9]{16,40}$/.test(id)) {
      var m = document.cookie.match('(?:^|; )' + KEY + '=([a-f0-9]{16,40})');
      id = m ? m[1] : '';
    }
    if (!id) {
      var b = new Uint8Array(12);
      try { crypto.getRandomValues(b); } catch (e) { for (var i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
      for (var j = 0; j < b.length; j++) id += ('0' + b[j].toString(16)).slice(-2);
    }
    try { localStorage.setItem(KEY, id); } catch (e) {}
    document.cookie = KEY + '=' + id + '; path=/; max-age=' + 3600 * 24 * 400 + '; SameSite=Lax';
    return id;
  }
  function gpuOf() {
    try {
      var gl = document.createElement('canvas').getContext('webgl') || document.createElement('canvas').getContext('experimental-webgl');
      if (!gl) return '';
      var ext = gl.getExtension('WEBGL_debug_renderer_info');
      var v = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      var r = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      return v + '~' + r + '~' + gl.getParameter(gl.MAX_TEXTURE_SIZE);
    } catch (e) { return ''; }
  }
  function canvasOf() {
    try {
      var c = document.createElement('canvas'); c.width = 240; c.height = 60;
      var x = c.getContext('2d');
      x.textBaseline = 'top'; x.font = '16px Arial'; x.fillStyle = '#f60'; x.fillRect(100, 1, 62, 20);
      x.fillStyle = '#069'; x.fillText('SafeCommerce অর্ডার 😃', 2, 15);
      x.fillStyle = 'rgba(102,204,0,0.7)'; x.fillText('SafeCommerce অর্ডার 😃', 4, 17);
      x.beginPath(); x.arc(50, 40, 18, 0, Math.PI * 2); x.stroke();
      return hash53(c.toDataURL());
    } catch (e) { return ''; }
  }
  var FP = null;
  function fingerprint() {
    if (FP) return FP;
    var s = window.screen || {};
    var ua = navigator.userAgent || '';
    var os = /Android/.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) ? 'ios' : /Windows/.test(ua) ? 'win' : /Mac OS/.test(ua) ? 'mac' : /Linux|CrOS/.test(ua) ? 'linux' : 'other';
    var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    var w = s.width || 0, h = s.height || 0;
    var hw = [Math.min(w, h), Math.max(w, h), s.colorDepth || 0, Math.round((window.devicePixelRatio || 1) * 100),
      navigator.hardwareConcurrency || 0, navigator.maxTouchPoints || 0, tz, os, gpuOf()].join('|');
    var br = [hw, canvasOf(), ua, (navigator.languages || []).join(','), navigator.language || '', (navigator.plugins || []).length].join('|');
    FP = { deviceId: deviceIdOf(), fpDevice: hash53(hw), fpBrowser: hash53(br) };
    return FP;
  }
  // Compute early (idle) so submit stays instant.
  try { (window.requestIdleCallback || setTimeout)(function () { fingerprint(); }, 1500); } catch (e) {}

  // ── Submit ──
  function onSubmit(e) {
    e.preventDefault();
    clearErrors();

    var btn = document.getElementById('submitBtn');
    var fields = collectFields();
    var payload = {
      offerId: state.offerId,
      quantity: state.qty,
      deliveryZoneId: state.zoneId,
      discount: state.discount || 0,
      fields: fields,
      tracking: Object.assign(readTracking(), {
        fillMs: state.formStart ? Date.now() - state.formStart : 0,
        webdriver: navigator.webdriver === true,
      }, (function () { try { return fingerprint(); } catch (e) { return {}; } })()),
    };

    if (btn) { btn.disabled = true; btn.classList.add('loading'); }

    fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (r) { return r.json().then(function (data) { return { status: r.status, data: data }; }); })
      .then(function (res) {
        var data = res.data;
        if (res.status === 201 && data.ok) {
          state.orderSubmitted = true;
          closeExitModal();
          // Fire browser Purchase with the SERVER's event_id → platform dedup.
          if (window.fbdTrackPurchase) {
            window.fbdTrackPurchase({
              eventId: data.eventId,
              orderNumber: data.orderNumber,
              value: data.total,
              contentId: state.offerId,
              quantity: state.qty,
              phone: fields && fields.phone,
              name: fields && fields.name,
            });
          }
          showThankYou(data);
          if (data.orderCall) {
            setTimeout(function () { showOrderCall(data.orderCall, data); }, CALL_DELAY_MS);
          }
          return;
        }
        if (data.duplicate) {
          message(data.message, 'info');
          return;
        }
        if (data.errors) {
          showErrors(data.errors);
          var zoneProblem = data.errors.deliveryZoneId
            ? 'এই মুহূর্তে অর্ডার নেওয়া যাচ্ছে না — ডেলিভারি এলাকা পাওয়া যায়নি। অনুগ্রহ করে আমাদের কল করুন।'
            : '';
          message(zoneProblem || data.message || 'ফর্মে কিছু ভুল আছে, ঠিক করে আবার চেষ্টা করুন।', 'error');
          return;
        }
        message(data.error || 'কিছু একটা সমস্যা হয়েছে, আবার চেষ্টা করুন।', 'error');
      })
      .catch(function () {
        message('নেটওয়ার্ক সমস্যা — ইন্টারনেট চেক করে আবার চেষ্টা করুন।', 'error');
      })
      .finally(function () {
        if (btn) { btn.disabled = false; btn.classList.remove('loading'); }
      });
  }

  // ── Order confirmation call screen ──
  // A phone-call style screen shown over the thank-you page. Accepting it plays
  // the merchant's voice file; the answer is stored beside the order. The
  // thank-you page sits underneath, so however this ends the customer is fine.
  var CALL_DELAY_MS = 1500;
  var CALL_RING_MS = 30000;

  function postCallEvent(token, event) {
    return fetch('/api/order-call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({ token: token, event: event, sourceUrl: location.origin + location.pathname }),
    }).then(function (r) {
      if (!r.ok) throw new Error('order-call ' + r.status);
      return r.json();
    });
  }

  // Ring tone generated in the browser (no file). Browsers may refuse sound
  // before a tap on this screen — then it just stays silent, with vibration.
  function startRinging() {
    var ctx = null;
    var gain = null;
    var timer = null;
    function burst() {
      if (navigator.vibrate) { try { navigator.vibrate([500, 250, 500]); } catch (e) {} }
      if (!gain) return;
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime + 1.2);
    }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        ctx = new AC();
        gain = ctx.createGain();
        gain.gain.value = 0;
        gain.connect(ctx.destination);
        [440, 480].forEach(function (hz) {
          var osc = ctx.createOscillator();
          osc.frequency.value = hz;
          osc.connect(gain);
          osc.start();
        });
        if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      }
    } catch (e) { ctx = null; gain = null; }
    burst();
    timer = setInterval(burst, 3000);
    return function stop() {
      clearInterval(timer);
      if (navigator.vibrate) { try { navigator.vibrate(0); } catch (e) {} }
      if (ctx) { try { ctx.close(); } catch (e) {} }
      ctx = null;
      gain = null;
    };
  }

  function callEl(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }
  function callBtn(cls, text, onClick) {
    var b = callEl('button', 'oc-btn ' + cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function showOrderCall(call, data) {
    pauseBgAudio(); // the call voice plays alone
    var audio = new Audio();
    audio.preload = 'auto';
    audio.src = call.audioUrl;

    var t = call.texts;
    var name = call.callerName || t.defaultName;
    var root = callEl('div', 'oc-backdrop');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', name);
    var card = callEl('div', 'oc-card ringing');
    var avatar = callEl('div', 'oc-avatar');
    if (call.callerImage) {
      var img = callEl('img');
      img.src = call.callerImage;
      img.alt = '';
      avatar.appendChild(img);
    } else {
      avatar.textContent = name.charAt(0);
    }
    var stateEl = callEl('p', 'oc-state', t.ringing);
    var body = callEl('div', 'oc-body');
    var actions = callEl('div', 'oc-actions');
    card.appendChild(avatar);
    card.appendChild(callEl('h2', 'oc-name', name));
    if (call.callerPhone) card.appendChild(callEl('p', 'oc-phone', call.callerPhone));
    card.appendChild(stateEl);
    card.appendChild(body);
    card.appendChild(actions);
    root.appendChild(card);
    document.body.appendChild(root);

    var stopRing = startRinging();
    var ringTimer = setTimeout(close, CALL_RING_MS); // unanswered → "No answer" in admin
    var clock = null;
    postCallEvent(call.token, 'shown').catch(function () {});

    function setActions(nodes) {
      actions.innerHTML = '';
      nodes.forEach(function (n) { actions.appendChild(n); });
    }
    function endAudio() {
      clearInterval(clock);
      try { audio.pause(); } catch (e) {}
    }
    function close() {
      clearTimeout(ringTimer);
      stopRing();
      endAudio();
      if (root.parentNode) root.parentNode.removeChild(root);
    }
    function askAnswer() {
      setActions([
        callBtn('oc-decline', t.cancel, askCancel),
        callBtn('oc-accept', t.confirm, function () { respond('confirmed'); }),
      ]);
    }
    function askCancel() {
      stateEl.textContent = t.cancelAsk;
      setActions([
        callBtn('oc-neutral', t.cancelBack, function () { stateEl.textContent = t.answerPrompt; askAnswer(); }),
        callBtn('oc-decline', t.cancelYes, function () { respond('cancelled'); }),
      ]);
    }
    function respond(action) {
      Array.prototype.forEach.call(actions.querySelectorAll('button'), function (b) { b.disabled = true; });
      postCallEvent(call.token, action).then(function (res) {
        // Customer confirmed on the call screen → "OrderConfirmed" custom event
        // (the server already sent it with this same id → deduplicated).
        if (action === 'confirmed' && res && res.confirmEventId && window.fbdTrackCustom) {
          window.fbdTrackCustom('OrderConfirmed', res.confirmEventId, { value: res.value, content_type: 'product' });
        }
        endAudio();
        card.classList.add('done');
        stateEl.textContent = action === 'confirmed' ? t.thanksConfirmed : t.thanksCancelled;
        setActions([]);
        body.innerHTML = '';
        setTimeout(close, 2500);
      }).catch(function () {
        stateEl.textContent = t.sendFailed;
        askAnswer();
      });
    }
    function accept() {
      clearTimeout(ringTimer);
      stopRing();
      card.classList.remove('ringing');
      postCallEvent(call.token, 'accepted').catch(function () {});
      audio.play().catch(function () {}); // a failed voice file must not block the answer

      var started = Date.now();
      function tick() {
        var s = Math.floor((Date.now() - started) / 1000);
        stateEl.textContent = (s < 600 ? '0' : '') + Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
      }
      tick();
      clock = setInterval(tick, 1000);
      audio.addEventListener('ended', function () { clearInterval(clock); stateEl.textContent = t.answerPrompt; });

      if (data.summary) body.appendChild(callEl('p', 'oc-summary', data.summary));
      if (data.total) body.appendChild(callEl('p', 'oc-total', t.totalLabel + ' ' + money(data.total)));
      var later = callBtn('oc-later', t.later, close);
      card.appendChild(later);
      askAnswer();
    }

    setActions([
      callBtn('oc-decline', t.decline, function () {
        postCallEvent(call.token, 'declined').catch(function () {});
        close();
      }),
      callBtn('oc-accept', t.accept, accept),
    ]);
  }

  function showThankYou(data) {
    var form = document.getElementById('orderForm');
    var ty = document.getElementById('thankyou');
    var num = document.getElementById('tyOrderNumber');
    var orderNumber = typeof data === 'object' ? data.orderNumber : data;
    if (num) num.textContent = '#' + toBn(orderNumber);

    if (typeof data === 'object') {
      var detailsBox = document.getElementById('tyOrderDetails');
      var summaryEl = document.getElementById('tyOrderSummary');
      var totalEl = document.getElementById('tyOrderTotal');
      if (summaryEl && data.summary) summaryEl.textContent = data.summary;
      if (totalEl && data.total) totalEl.textContent = money(data.total);
      if (detailsBox && (data.summary || data.total)) detailsBox.hidden = false;
    }

    if (form) form.hidden = true;
    if (ty) { ty.hidden = false; ty.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  }

  // ── Exit Intent Survey & Special Discount Modal ──
  var exitModalShown = false;

  function closeExitModal() {
    var modal = document.getElementById('exitIntentModal');
    if (modal) {
      modal.classList.remove('active');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  function openExitModal() {
    if (exitModalShown || state.orderSubmitted) return;
    try {
      if (sessionStorage.getItem('fbd_exit_modal_shown') === '1') return;
    } catch (e) {}

    exitModalShown = true;
    try { sessionStorage.setItem('fbd_exit_modal_shown', '1'); } catch (e) {}

    var mainPhone = document.querySelector('input[name="phone"]') || document.querySelector('input[type="tel"]');
    var exitPhone = document.getElementById('exitLeadPhone');
    if (exitPhone && mainPhone && mainPhone.value && !exitPhone.value) {
      exitPhone.value = mainPhone.value.trim();
    }

    var modal = document.getElementById('exitIntentModal');
    if (modal) {
      modal.classList.add('active');
      modal.setAttribute('aria-hidden', 'false');
    }
  }

  function getSelectedExitReason() {
    var checked = document.querySelector('input[name="exit_reason"]:checked');
    return checked ? checked.value : 'দাম একটু বেশি মনে হচ্ছে';
  }

  function sendExitLeadToServer(phone, reason) {
    try {
      fetch('/api/checkout/exit-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          phone: phone,
          reason: reason,
          offerId: state.offerId,
        }),
      }).catch(function () {});
    } catch (e) {}
  }

  function wireExitIntentModal() {
    var modal = document.getElementById('exitIntentModal');
    if (!modal) return;

    // Reason pills single-click checkmark selection
    var pills = modal.querySelectorAll('.exit-reason-pill');
    pills.forEach(function (pill) {
      pill.addEventListener('click', function () {
        pills.forEach(function (p) { p.classList.remove('selected'); });
        pill.classList.add('selected');
        var radio = pill.querySelector('input[type="radio"]');
        if (radio) radio.checked = true;
      });
    });

    // Close buttons & backdrop click
    var closeBtn = document.getElementById('closeExitModalBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeExitModal);

    var dismissBtn = document.getElementById('exitDismissBtn');
    if (dismissBtn) dismissBtn.addEventListener('click', closeExitModal);

    var successCloseBtn = document.getElementById('exitSuccessCloseBtn');
    if (successCloseBtn) successCloseBtn.addEventListener('click', closeExitModal);

    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeExitModal();
    });

    // Action 1: "২০৳ ডিসকাউন্টে এখনই অর্ডার করব"
    var claimBtn = document.getElementById('exitClaimDiscountBtn');
    if (claimBtn) {
      claimBtn.addEventListener('click', function () {
        var exitPhone = document.getElementById('exitLeadPhone');
        var phoneVal = exitPhone ? exitPhone.value.trim() : '';
        var reason = getSelectedExitReason();

        if (phoneVal) {
          var mainPhone = document.querySelector('input[name="phone"]') || document.querySelector('input[type="tel"]');
          if (mainPhone) {
            mainPhone.value = phoneVal;
            mainPhone.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
        // Always notify the server — it grants the discount per session.
        sendExitLeadToServer(phoneVal, reason);

        // Apply 20 Tk discount
        state.discount = 20;
        recompute();
        closeExitModal();

        // Smooth scroll to checkout form
        var checkoutEl = document.getElementById('checkout');
        if (checkoutEl) {
          checkoutEl.scrollIntoView({ behavior: 'smooth' });
        }
      });
    }

    // Action 2: "প্রতিনিধি আমাকে কল দিয়ে সমাধান দিক"
    var callBtn = document.getElementById('exitRequestCallBtn');
    if (callBtn) {
      callBtn.addEventListener('click', function () {
        var exitPhone = document.getElementById('exitLeadPhone');
        var errEl = document.getElementById('exitPhoneError');
        var rawPhone = exitPhone ? exitPhone.value.trim() : '';
        var digits = rawPhone.replace(/\D/g, '');
        if (digits.length === 13 && digits.indexOf('8801') === 0) digits = digits.slice(2);

        if (!/^01[3-9]\d{8}$/.test(digits)) {
          if (errEl) errEl.textContent = 'অনুগ্রহ করে সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 017XXXXXXXX)';
          if (exitPhone) exitPhone.focus();
          return;
        }
        if (errEl) errEl.textContent = '';

        var reason = getSelectedExitReason();
        callBtn.disabled = true;

        var mainPhone = document.querySelector('input[name="phone"]') || document.querySelector('input[type="tel"]');
        if (mainPhone) {
          mainPhone.value = digits;
          mainPhone.dispatchEvent(new Event('input', { bubbles: true }));
        }

        sendExitLeadToServer(digits, reason);

        var mainContent = document.getElementById('exitModalMainContent');
        var successContent = document.getElementById('exitModalSuccessContent');
        if (mainContent) mainContent.style.display = 'none';
        if (successContent) successContent.style.display = 'block';
      });
    }

    // Desktop mouseleave trigger
    document.addEventListener('mouseleave', function (e) {
      if (e.clientY <= 15) {
        openExitModal();
      }
    });

    // Mobile back button trap using History API
    try {
      if (window.history && window.history.pushState) {
        window.history.pushState({ fbdPage: true }, '', window.location.href);
        window.addEventListener('popstate', function () {
          if (!exitModalShown && !state.orderSubmitted) {
            openExitModal();
          }
        });
      }
    } catch (e) {}
  }

  // YouTube click-to-play: swap the thumbnail for the real player on tap.
  // referrerpolicy is required — YouTube rejects embeds without a Referer (Error 153).
  function wireVideoFacades() {
    document.querySelectorAll('.yt-facade[data-yt]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var iframe = document.createElement('iframe');
        iframe.src = 'https://www.youtube.com/embed/' + encodeURIComponent(btn.getAttribute('data-yt')) + '?rel=0&autoplay=1&playsinline=1';
        iframe.title = 'Product Video';
        iframe.setAttribute('frameborder', '0');
        iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
        iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
        iframe.setAttribute('allowfullscreen', '');
        btn.replaceWith(iframe);
      });
    });
  }

  // Autofill/paste often gives "+8801XXXXXXXXX", "8801…" or "1XXXXXXXXX" (no
  // leading 0). Rewrite to the local 01XXXXXXXXX form once it's a complete,
  // valid number — never mid-typing — so the customer sees the right number.
  function normalizeBdPhone(value) {
    var d = String(value || '').replace(/\D/g, '');
    if (d.indexOf('880') === 0) d = d.slice(2);
    else if (d.length === 10 && d.charAt(0) === '1') d = '0' + d;
    return /^01[3-9]\d{8}$/.test(d) ? d : null;
  }
  function wirePhoneNormalizer() {
    document.querySelectorAll('#orderForm input[name="phone"], #exitLeadPhone').forEach(function (el) {
      function fix() {
        var n = normalizeBdPhone(el.value);
        if (n && n !== el.value) {
          el.value = n;
          // let draft capture / tracking / review listeners see the new value
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
      el.addEventListener('input', fix);
      el.addEventListener('change', fix);
      el.addEventListener('blur', fix);
      fix(); // value may already be autofilled before scripts ran
    });
  }

  function boot() {
    init();
    wireVideoFacades();
    wirePhoneNormalizer();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
