/**
 * @jest-environment jsdom
 */
const { loadRendererFixture, setRendererSetting } = require('./helpers/renderer-fixture');

let addressInput;
let getSuggestions;

function dispatchInput(value, inputType = 'insertText') {
  addressInput.value = value;
  const event = new window.Event('input', { bubbles: true });
  event.inputType = inputType;
  addressInput.dispatchEvent(event);
}

async function flushCompletion() {
  jest.advanceTimersByTime(60);
  await Promise.resolve();
  await Promise.resolve();
}

beforeAll(() => {
  jest.useFakeTimers();
  loadRendererFixture();
  addressInput = document.getElementById('address-input');
  getSuggestions = jest.fn();
  window.naptureAPI.getSuggestions = getSuggestions;
});

afterAll(() => {
  jest.useRealTimers();
});

beforeEach(() => {
  setRendererSetting('inlineAutocomplete', true);
  getSuggestions.mockReset();
  addressInput.classList.remove('hidden');
  addressInput.value = '';
  addressInput.focus();
});

afterEach(() => {
  setRendererSetting('inlineAutocomplete', true);
});

describe('Address bar inline domain autocomplete', () => {
  it('fills the bar with the domain and selects only the untyped suffix', async () => {
    getSuggestions.mockResolvedValue(['you', ['youtube.com']]);

    dispatchInput('you');
    await flushCompletion();

    expect(getSuggestions).toHaveBeenCalledWith('you');
    expect(addressInput.value).toBe('youtube.com');
    expect(addressInput.selectionStart).toBe(3);
    expect(addressInput.selectionEnd).toBe(11);
  });

  it('keeps the original text when there is no domain match', async () => {
    getSuggestions.mockResolvedValue(['zzz', []]);

    dispatchInput('zzz');
    await flushCompletion();

    expect(addressInput.value).toBe('zzz');
  });

  it('stops completing domains when the setting is turned off', async () => {
    setRendererSetting('inlineAutocomplete', false);

    dispatchInput('you');
    await flushCompletion();

    expect(getSuggestions).not.toHaveBeenCalled();
    expect(addressInput.value).toBe('you');
  });

  it('does not request completions for paths, schemes or internal pages', async () => {
    dispatchInput('youtube.com/watch');
    await flushCompletion();
    dispatchInput('https://youtube');
    await flushCompletion();
    dispatchInput('settings');
    await flushCompletion();

    expect(getSuggestions).not.toHaveBeenCalled();
  });

  it('does not refill the completion after Backspace', async () => {
    getSuggestions.mockResolvedValue(['you', ['youtube.com']]);
    dispatchInput('you');
    await flushCompletion();
    expect(addressInput.value).toBe('youtube.com');

    getSuggestions.mockClear();
    dispatchInput('you', 'deleteContentBackward');
    await flushCompletion();

    expect(getSuggestions).not.toHaveBeenCalled();
    expect(addressInput.value).toBe('you');
  });

  it('reverts to the typed text on Escape', async () => {
    getSuggestions.mockResolvedValue(['you', ['youtube.com']]);
    dispatchInput('you');
    await flushCompletion();

    addressInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(addressInput.value).toBe('you');
    expect(addressInput.selectionStart).toBe(3);
    expect(addressInput.selectionEnd).toBe(3);
  });

  it.each(['Tab', 'ArrowRight'])('accepts the completion with %s', async (key) => {
    getSuggestions.mockResolvedValue(['you', ['youtube.com']]);
    dispatchInput('you');
    await flushCompletion();

    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    addressInput.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(addressInput.value).toBe('youtube.com');
    expect(addressInput.selectionStart).toBe(11);
    expect(addressInput.selectionEnd).toBe(11);

    // Once accepted, Escape must not undo the value.
    addressInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(addressInput.value).toBe('youtube.com');
  });

  it('leaves Shift+Tab alone while a completion is pending', async () => {
    getSuggestions.mockResolvedValue(['you', ['youtube.com']]);
    dispatchInput('you');
    await flushCompletion();

    const event = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    addressInput.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(addressInput.value).toBe('youtube.com');
    expect(addressInput.selectionStart).toBe(3);
    expect(addressInput.selectionEnd).toBe(11);
  });

  it('ignores a slow response for older typed text', async () => {
    let resolveFirst;
    getSuggestions
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(['yout', ['youtube.com']]);

    dispatchInput('you');
    jest.advanceTimersByTime(60);
    dispatchInput('yout');
    await flushCompletion();
    expect(addressInput.value).toBe('youtube.com');
    expect(addressInput.selectionStart).toBe(4);

    resolveFirst(['you', ['youtube.com']]);
    await Promise.resolve();
    await Promise.resolve();

    expect(addressInput.value).toBe('youtube.com');
    expect(addressInput.selectionStart).toBe(4);
  });
});
