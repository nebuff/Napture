// New tab page script. Values arrive in the JSON block #page-data.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);
var snippetList = window.NaptureSnippets ? window.NaptureSnippets.parseList(JSON.stringify(PAGE_DATA.snippets)) : [];
var input = document.getElementById("si");
var form = document.getElementById("sf");
var sugBox = document.getElementById("suggestions");
var page = document.getElementById("page");
var sc = document.getElementById("sc");
var selectedIndex = -1;
var currentSuggestions = [];
var isSubmitting = false;
function navigateTo(value) {
  if (!value) return;
  try {
    var parsed = new URL(value, "https://napture.invalid/");
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "napture:") {
      window.location.href = parsed.href;
    }
  } catch (e) {}
}
function submitQuery(q) {
  if (!q || isSubmitting) return;
  var snippetTarget = window.NaptureSnippets ? window.NaptureSnippets.resolve(q, snippetList) : null;
  if (snippetTarget) {
    isSubmitting = true;
    if (sugBox) sugBox.classList.add("hidden");
    if (sc) sc.classList.add("fly-up");
    if (page) page.classList.add("exiting");
    setTimeout(function() { navigateTo(snippetTarget); }, 200);
    return;
  }
  isSubmitting = true;
  var targetUrl = q;
  if (/^[a-zA-Z0-9+-.]+:\/\//.test(q)) {
    targetUrl = q;
  } else if (/^(about|settings|keyboard|shortcuts|welcome|start|newtab)$/i.test(q)) {
    targetUrl = "napture://" + q + "/";
  } else if (/^([\w-]+\.)+[\w-]+([\/].*)?$/i.test(q) && q.indexOf(" ") === -1) {
    targetUrl = "https://" + q;
  } else {
    var searchBaseUrl = PAGE_DATA.searchBaseUrl;
    targetUrl = searchBaseUrl + encodeURIComponent(q);
  }
  if (sugBox) sugBox.classList.add("hidden");
  if (sc) sc.classList.add("fly-up");
  if (page) page.classList.add("exiting");
  setTimeout(function() {
    navigateTo(targetUrl);
  }, 200);
}
form.addEventListener("submit", function(e) {
  e.preventDefault();
  if (selectedIndex >= 0 && currentSuggestions[selectedIndex]) {
    submitQuery(currentSuggestions[selectedIndex]);
  } else {
    submitQuery(input.value.trim());
  }
});
var debounceTimer;
var inlinePrefix = "";
function clearInlineCompletion() {
  inlinePrefix = "";
  if (sugBox) sugBox.innerHTML = "";
  if (sugBox) sugBox.classList.add("hidden");
  currentSuggestions = [];
  selectedIndex = -1;
}
function applyInlineCompletion(typed, suggestion) {
  if (typeof suggestion !== "string") return;
  var domain = suggestion.trim();
  if (!domain || domain.length <= typed.length) return;
  if (domain.slice(0, typed.length).toLowerCase() !== typed.toLowerCase()) return;
  // Only a bare host can be appended inline; engine phrases stay in the list.
  if (domain.indexOf(".") === -1 || /[\s/]/.test(domain) || domain.indexOf("://") !== -1) return;
  inlinePrefix = typed;
  input.value = typed + domain.slice(typed.length);
  try { input.setSelectionRange(typed.length, input.value.length); } catch (e) {}
}
function acceptInlineCompletion() {
  if (!inlinePrefix) return;
  inlinePrefix = "";
  try {
    var end = input.value.length;
    input.setSelectionRange(end, end);
  } catch (err) {}
}
input.addEventListener("input", function(e) {
  clearTimeout(debounceTimer);
  var typed = input.value;
  var val = typed.trim();
  // Spaces are allowed so multi-word queries can ask for engine suggestions.
  if (!val || val.indexOf("://") !== -1 || val.indexOf("/") !== -1 || /^(about|settings|keyboard|shortcuts|welcome|start|newtab|history)$/i.test(val)) {
    clearInlineCompletion();
    return;
  }
  var snippetMatches = (val.charAt(0) === "." && window.NaptureSnippets) ? window.NaptureSnippets.suggestions(val, snippetList) : [];
  if (snippetMatches.length > 0) {
    inlinePrefix = "";
    currentSuggestions = snippetMatches;
    renderSuggestions();
    return;
  }
  clearInlineCompletion();
  if (e && e.inputType && e.inputType.indexOf("delete") === 0) return;
  debounceTimer = setTimeout(function() {
    fetch("napture://suggest?q=" + encodeURIComponent(val))
      .then(function(res) { return res.json(); })
      .then(function(data) {
        if (input.value !== typed) return;
        var list = (data && Array.isArray(data[1])) ? data[1].filter(function(s) { return typeof s === "string" && s.trim(); }) : [];
        currentSuggestions = list;
        selectedIndex = -1;
        if (list.length > 0) renderSuggestions();
        // The first entry is a domain completion when history had a match.
        applyInlineCompletion(typed, list[0]);
      })
      .catch(function() {});
  }, 60);
});
function renderSuggestions() {
  if (currentSuggestions.length === 0) {
    sugBox.innerHTML = "";
    sugBox.classList.add("hidden");
    selectedIndex = -1;
    return;
  }
  sugBox.innerHTML = "";
  currentSuggestions.forEach(function(sug, idx) {
    var item = document.createElement("div");
    item.className = "sug-item" + (idx === selectedIndex ? " selected" : "");
    item.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><span>' + escapeHtml(sug) + '</span>';
    item.addEventListener("mousedown", function(e) {
      e.preventDefault();
      input.value = sug;
      submitQuery(sug);
    });
    sugBox.appendChild(item);
  });
  sugBox.classList.remove("hidden");
}
function escapeHtml(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}
input.addEventListener("keydown", function(e) {
  if (inlinePrefix && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "Tab" || e.key === "ArrowRight")) {
    e.preventDefault();
    acceptInlineCompletion();
    return;
  }
  if (e.key === "ArrowDown") {
    if (currentSuggestions.length > 0) {
      e.preventDefault();
      selectedIndex = (selectedIndex + 1) % currentSuggestions.length;
      input.value = currentSuggestions[selectedIndex];
      renderSuggestions();
    }
  } else if (e.key === "ArrowUp") {
    if (currentSuggestions.length > 0) {
      e.preventDefault();
      selectedIndex = (selectedIndex - 1 + currentSuggestions.length) % currentSuggestions.length;
      input.value = currentSuggestions[selectedIndex];
      renderSuggestions();
    }
  } else if (e.key === "Escape") {
    if (inlinePrefix) {
      var prefix = inlinePrefix;
      clearInlineCompletion();
      input.value = prefix;
      try { input.setSelectionRange(prefix.length, prefix.length); } catch (err) {}
    } else {
      sugBox.classList.add("hidden");
    }
  }
});
document.addEventListener("click", function(e) {
  if (!form.contains(e.target) && !sugBox.contains(e.target)) {
    sugBox.classList.add("hidden");
  }
});
window.addEventListener("pageshow", function(e) {
  isSubmitting = false;
  inlinePrefix = "";
  if (sc) sc.classList.remove("fly-up");
  if (page) page.classList.remove("exiting");
  if (input) {
    input.value = "";
    input.focus();
  }
});
window.__naptureResume = function() {
  if (input) {
    input.focus();
  }
};
