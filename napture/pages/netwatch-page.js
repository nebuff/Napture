// Napture NetWatch warning page script. Values arrive in the JSON block
// #page-data and are never written as HTML.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);
var target = PAGE_DATA.targetUrl;

function isSafeNavigation(value) {
  try {
    var parsed = new URL(value, 'https://napture.invalid/');
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'napture:';
  } catch (e) {
    return false;
  }
}

function goBackToSafety() {
  if (window.history.length > 1) {
    window.history.back();
    return;
  }
  if (typeof window.location.replace === 'function') {
    window.location.replace('napture://welcome');
  } else {
    window.location.href = 'napture://welcome';
  }
}

function navigateToTarget() {
  if (!target || !isSafeNavigation(target)) return;
  if (typeof window.location.replace === 'function') {
    window.location.replace(target);
  } else {
    window.location.href = target;
  }
}

var backButton = document.getElementById('btn-back');
if (backButton) backButton.addEventListener('click', goBackToSafety);

var continueButton = document.getElementById('btn-continue');
var confirmPanel = document.getElementById('netwatch-confirm');
var confirmYes = document.getElementById('btn-continue-confirm');
var confirmCancel = document.getElementById('btn-continue-cancel');

if (continueButton && confirmPanel) {
  continueButton.addEventListener('click', function () {
    confirmPanel.hidden = false;
    continueButton.hidden = true;
    if (confirmCancel) confirmCancel.focus();
  });
}

if (confirmCancel && continueButton && confirmPanel) {
  confirmCancel.addEventListener('click', function () {
    confirmPanel.hidden = true;
    continueButton.hidden = false;
    continueButton.focus();
  });
}

if (confirmYes) {
  confirmYes.addEventListener('click', async function () {
    if (!target) return;
    confirmYes.disabled = true;
    if (window.naptureAPI && typeof window.naptureAPI.netwatchContinue === 'function') {
      try {
        await window.naptureAPI.netwatchContinue(target);
      } catch (e) {}
    }
    navigateToTarget();
  });
}
