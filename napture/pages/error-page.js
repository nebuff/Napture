// Web error page script. Values arrive in the JSON block #page-data and are
// written as text and as link targets, never as HTML.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);
var target = PAGE_DATA.targetUrl;
var root = document.documentElement;

if (PAGE_DATA.kind) {
  root.setAttribute('data-error-kind', PAGE_DATA.kind);
}

function navigateTo(value, replace) {
  if (!value) return;
  try {
    var parsed = new URL(value, 'https://napture.invalid/');
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'napture:') {
      // Replace the error entry so Back returns to the page before the failed
      // navigation instead of reopening the error screen.
      if (replace && typeof window.location.replace === 'function') {
        window.location.replace(parsed.href);
      } else {
        window.location.href = parsed.href;
      }
    }
  } catch (e) {}
}

function retry() {
  if (target) {
    navigateTo(target, true);
  } else {
    window.location.reload();
  }
}

async function continueAnyway() {
  if (!target) return;
  var button = document.getElementById('btn-continue');
  if (button) {
    button.disabled = true;
    button.classList.add('is-loading');
  }
  if (window.naptureAPI && typeof window.naptureAPI.allowCertificateError === 'function') {
    try {
      await window.naptureAPI.allowCertificateError(target);
    } catch (e) {}
  }
  navigateTo(target, true);
}

var domainEl = document.getElementById('error-domain');
if (domainEl) domainEl.textContent = PAGE_DATA.domain;
var titleEl = document.getElementById('error-title');
if (titleEl) titleEl.textContent = PAGE_DATA.title;
var messageEl = document.getElementById('error-message');
if (messageEl) messageEl.textContent = PAGE_DATA.message;
var reasonEl = document.getElementById('error-reason');
if (reasonEl) reasonEl.textContent = PAGE_DATA.reason;

var retryButton = document.getElementById('btn-retry');
if (retryButton) retryButton.addEventListener('click', retry);
var continueButton = document.getElementById('btn-continue');
if (continueButton) continueButton.addEventListener('click', continueAnyway);
