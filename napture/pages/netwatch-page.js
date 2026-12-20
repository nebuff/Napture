// Napture NetWatch warning page script. Values arrive in the JSON block
// #page-data and are only sent back to the main process, never written as HTML
// or assigned to window.location.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);
var target = PAGE_DATA.targetUrl;

function goBackToSafety() {
  if (window.history.length > 1) {
    window.history.back();
    return;
  }
  if (window.naptureAPI && typeof window.naptureAPI.navigate === 'function') {
    window.naptureAPI.navigate('napture://welcome');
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
        // The main process grants one navigation and loads the target itself.
        await window.naptureAPI.netwatchContinue(target);
      } catch (e) {}
    }
  });
}
