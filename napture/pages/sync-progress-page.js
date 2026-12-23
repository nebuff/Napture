// First-sync progress window script. The markup is written next to this file in
// userData, so the page loads this as a sibling and needs no inline code.
const progressBar = document.getElementById('progress-bar');
const statusTitle = document.getElementById('status-title');
const statusSubtitle = document.getElementById('status-subtitle');
const stageVal = document.getElementById('stage-val');
const timeVal = document.getElementById('time-val');
const cancelBtn = document.getElementById('sync-cancel');
const closeBtn = document.getElementById('sync-close');

const logo = document.querySelector('.brand-logo');
if (logo) {
  logo.addEventListener('error', () => {
    logo.style.display = 'none';
  });
}

let finished = false;

function setRunning(isRunning) {
  if (cancelBtn) {
    cancelBtn.hidden = !isRunning;
    cancelBtn.disabled = false;
    cancelBtn.textContent = 'Cancel';
  }
  if (closeBtn) closeBtn.hidden = isRunning;
}

function renderProgress(data) {
  if (!data || typeof data !== 'object') return;
  const {
    title,
    activity,
    subtitle,
    stage,
    stageLabel,
    done,
    total,
    isComplete,
    summary,
    canceled,
    error
  } = data;

  if (title) statusTitle.textContent = title;
  if (activity || subtitle) statusSubtitle.textContent = activity || subtitle;

  const hasTotal = typeof total === 'number' && total > 0 && Number.isFinite(total);
  const doneCount = typeof done === 'number' && Number.isFinite(done) ? done : 0;

  if (isComplete) {
    finished = true;
    progressBar.classList.remove('indeterminate');
    if (canceled) {
      progressBar.style.width = '0%';
      timeVal.textContent = 'Canceled';
    } else if (error) {
      progressBar.style.width = '100%';
      timeVal.textContent = 'Stopped';
    } else {
      progressBar.style.width = '100%';
      timeVal.textContent = 'Complete';
    }
    setRunning(false);
    if (summary) statusSubtitle.textContent = summary;
    if (stageLabel || stage) stageVal.textContent = stageLabel || stage;
    return;
  }

  finished = false;
  setRunning(true);
  if (hasTotal) {
    const percent = Math.max(0, Math.min(100, Math.round((doneCount / total) * 100)));
    progressBar.classList.remove('indeterminate');
    progressBar.style.width = percent + '%';
    timeVal.textContent = doneCount + ' / ' + total;
  } else {
    progressBar.classList.add('indeterminate');
    progressBar.style.width = '';
    timeVal.textContent = stage === 'scanning' ? 'Please wait…' : 'Working…';
  }
  if (stageLabel || stage) stageVal.textContent = stageLabel || stage;
  else if (error) stageVal.textContent = 'Failed';
}

if (window.naptureAPI && window.naptureAPI.onSyncProgress) {
  window.naptureAPI.onSyncProgress(renderProgress);
}

if (cancelBtn) {
  cancelBtn.addEventListener('click', async () => {
    cancelBtn.disabled = true;
    cancelBtn.textContent = 'Canceling…';
    try {
      if (window.naptureAPI && window.naptureAPI.cancelSync) {
        const result = await window.naptureAPI.cancelSync();
        if (result && result.canceled === false && !finished) {
          cancelBtn.disabled = false;
          cancelBtn.textContent = 'Cancel';
        }
      }
    } catch (e) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = 'Cancel';
    }
  });
}

if (closeBtn) {
  closeBtn.addEventListener('click', () => {
    if (window.naptureAPI && window.naptureAPI.closeWindow) {
      window.naptureAPI.closeWindow();
    }
  });
}

setRunning(true);
