
    const shell = document.getElementById('updater-shell');
    const pb = document.getElementById('progress-bar');
    const st = document.getElementById('status-title');
    const ss = document.getElementById('status-subtitle');
    const speed = document.getElementById('speed-val');
    const time = document.getElementById('time-val');
    const cancelBtn = document.getElementById('cancel-btn');
    function fmtSpeed(bps) {
      const v = Number(bps) || 0;
      if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB/s';
      if (v >= 1024) return Math.round(v / 1024) + ' KB/s';
      return Math.max(0, Math.round(v)) + ' B/s';
    }
    function fmtBytes(bytes) {
      const value = Number(bytes) || 0;
      if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
      if (value >= 1024) return Math.round(value / 1024) + ' KB';
      return Math.round(value) + ' B';
    }
    function fmtTime(sec) {
      if (sec === undefined || sec === null || !isFinite(Number(sec)) || sec < 0) return 'Estimating time...';
      const total = Math.round(Number(sec));
      if (total === 0) return 'Almost done';
      if (total < 60) return '~' + total + 's left';
      return '~' + Math.floor(total / 60) + 'm ' + (total % 60) + 's left';
    }
    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadProgress) {
      window.naptureAPI.onUpdateDownloadProgress((data) => {
        if (!data) return;
        if (data.isExtracting) {
          const text = data.status || 'Applying the update...';
          shell.classList.remove('is-error');
          if (cancelBtn) cancelBtn.hidden = true;
          st.textContent = /^restarting\b/i.test(text) ? 'Restarting Napture' : 'Installing update';
          ss.textContent = text;
          pb.style.width = '100%';
          speed.textContent = 'Finishing up';
          time.textContent = 'Please wait...';
          return;
        }
        const pct = Math.min(100, Math.max(0, Number(data.percent) || 0));
        const resumedFrom = Math.max(0, Number(data.resumedFromBytes) || 0);
        shell.classList.remove('is-error');
        if (cancelBtn) cancelBtn.hidden = false;
        pb.style.width = pct + '%';
        st.textContent = pct >= 100 ? 'Download complete' : (resumedFrom > 0 ? 'Resuming update' : 'Downloading update');
        ss.textContent = pct >= 100
          ? 'Applying the new version of Napture...'
          : (resumedFrom > 0
            ? 'Resuming from ' + fmtBytes(resumedFrom) + ' already downloaded.'
            : 'Downloading the Napture update package...');
        speed.textContent = pct >= 100 ? 'Download complete' : fmtSpeed(data.speedBps) + ' \u00b7 ' + Math.round(pct) + '%';
        time.textContent = pct >= 100 ? 'Finishing up...' : fmtTime(data.remainingSeconds);
      });
    }
    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadError) {
      window.naptureAPI.onUpdateDownloadError((data) => {
        shell.classList.add('is-error');
        if (cancelBtn) cancelBtn.hidden = true;
        st.textContent = 'Update failed';
        ss.textContent = (data && data.error) || 'An error occurred during the update.';
        pb.style.width = '100%';
        speed.textContent = 'Update stopped';
        time.textContent = 'Closing shortly...';
      });
    }
    if (cancelBtn) {
      if (!window.naptureAPI || !window.naptureAPI.cancelUpdate) {
        cancelBtn.hidden = true;
      } else {
        cancelBtn.addEventListener('click', () => {
          cancelBtn.disabled = true;
          cancelBtn.textContent = 'Cancelling...';
          window.naptureAPI.cancelUpdate().then((res) => {
            if (!res || !res.cancelled) cancelBtn.hidden = true;
          }).catch(() => {
            cancelBtn.disabled = false;
            cancelBtn.textContent = 'Cancel';
          });
        });
      }
    }
    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadCancelled) {
      window.naptureAPI.onUpdateDownloadCancelled(() => {
        if (cancelBtn) { cancelBtn.hidden = true; cancelBtn.disabled = true; }
        shell.classList.remove('is-error');
        st.textContent = 'Update cancelled';
        ss.textContent = 'Nothing was changed. Your download will resume when you try again.';
        pb.style.width = '0%';
        speed.textContent = '';
        time.textContent = 'Closing...';
      });
    }
  