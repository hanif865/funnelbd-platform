// PWA helpers: service worker, install prompt and Web Push subscription.
import { api } from './api.js';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

// Chrome/Android fire this once when the app can be installed; keep it for the Install button.
let installEvent = null;
const installListeners = new Set();
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; installListeners.forEach((f) => f(true)); });
window.addEventListener('appinstalled', () => { installEvent = null; installListeners.forEach((f) => f(false)); });
export const canInstall = () => !!installEvent;
export function onInstallChange(fn) { installListeners.add(fn); return () => installListeners.delete(fn); }
export async function promptInstall() {
  if (!installEvent) return false;
  installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  return outcome === 'accepted';
}

export function registerServiceWorker(navigate) {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(() => {});
  });
  // A notification tap while the app is open: go to the order inside the app.
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'navigate' && e.data.url && navigate) navigate(e.data.url);
    if (e.data?.type === 'push' && soundOn()) playOrderSound();
  });
}

// In-app order sound (plays while the panel is open; the phone's own
// notification sound is set in the phone's settings — see Notifications page).
export const SOUND_URL = '/admin/order-sound.wav';
const SOUND_KEY = 'sc_order_sound';
export const soundOn = () => localStorage.getItem(SOUND_KEY) !== 'off';
export const setSoundOn = (on) => localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
let audio = null;
export function playOrderSound() {
  try {
    audio = audio || new Audio(SOUND_URL);
    audio.currentTime = 0;
    return audio.play().catch(() => {});
  } catch { return Promise.resolve(); }
}

function urlB64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/admin/');
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Ask permission, subscribe this device and register it with the server. */
export async function enablePush() {
  if (!pushSupported()) throw new Error('This browser does not support notifications.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for this site. Allow them in the browser’s site settings, then try again.' : 'Permission was not given.');
  const reg = (await navigator.serviceWorker.getRegistration('/admin/')) || (await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }));
  await navigator.serviceWorker.ready;
  const { publicKey } = await api('/push');
  const key = urlB64ToUint8Array(publicKey);
  let sub = await reg.pushManager.getSubscription();
  const oldKey = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  if (sub && oldKey && (oldKey.length !== key.length || oldKey.some((v, i) => v !== key[i]))) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); }
    catch (e) { throw new Error('This phone could not register for alerts (' + (e.message || e.name) + '). Make sure Google Play services / Chrome are up to date, then try again.'); }
  }
  await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  return sub;
}

/** Re-send an existing browser subscription to the server (it was lost or never saved). */
export async function registerExisting(sub) {
  await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}
