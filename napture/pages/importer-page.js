// Importer window script. The markup is written next to this file in userData,
// so the page loads this as a sibling and needs no inline code.
const progressBar = document.getElementById('progress-bar');
const statusTitle = document.getElementById('status-title');
const statusSubtitle = document.getElementById('status-subtitle');
const speedVal = document.getElementById('speed-val');
const timeVal = document.getElementById('time-val');

const logo = document.querySelector('.brand-logo');
if (logo) {
  logo.addEventListener('error', () => {
    logo.style.display = 'none';
  });
}

if (window.naptureAPI && window.naptureAPI.onImportProgress) {
  window.naptureAPI.onImportProgress((data) => {
    const { title, subtitle, count, isComplete } = data;
    if (title) statusTitle.textContent = title;
    if (subtitle) statusSubtitle.textContent = subtitle;
    if (count !== undefined) speedVal.textContent = count + ' Bookmarks';
    if (isComplete) {
      progressBar.classList.remove('indeterminate');
      progressBar.style.width = '100%';
      timeVal.textContent = 'Complete';
    }
  });
}
