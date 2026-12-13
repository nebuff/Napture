// Web error page script. Values arrive in the JSON block #page-data and are
// written as text and as link targets, never as HTML.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);
var target = PAGE_DATA.targetUrl;

function navigateTo(value) {
  if (!value) return;
  try {
    var parsed = new URL(value, 'https://napture.invalid/');
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'napture:') {
      window.location.href = parsed.href;
    }
  } catch (e) {}
}

function retry() {
  if (target) {
    navigateTo(target);
  } else {
    window.location.reload();
  }
}

async function continueAnyway() {
  if (!target) return;
  if (window.naptureAPI && typeof window.naptureAPI.allowCertificateError === 'function') {
    try {
      await window.naptureAPI.allowCertificateError(target);
    } catch (e) {}
  }
  navigateTo(target);
}

document.getElementById('error-domain').textContent = PAGE_DATA.domain;
document.getElementById('error-title').textContent = PAGE_DATA.title;
document.getElementById('error-message').textContent = PAGE_DATA.message;
document.getElementById('error-reason').textContent = PAGE_DATA.reason;
document.getElementById('btn-retry').addEventListener('click', retry);
document.getElementById('btn-continue').addEventListener('click', continueAnyway);
