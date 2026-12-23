import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeDom } from './fakedom.mjs';
import { calls, emit, internals, sent } from './tauri.mjs';

installFakeDom();
const { buildPrompt } = await import('../src/views/chat.ts');
const { novoChatSection } = await import('../src/settings/novo-chat.ts');
const { State, DEFAULT_SETTINGS } = await import('../src/core/state.ts');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const plainInvoke = internals.invoke;
let view;
let answer;
beforeEach(() => {
  calls.length = 0;
  State.settings = { ...DEFAULT_SETTINGS, chatProvider: 'codex' };
  State.chatHistory = [{ id: 1, role: 'assistant', content: 'private Novo account history' }];
  State.view = 'prompt';
  State.droppedFile = null;
  answer = async () => ({ text: 'Local Codex answer' });
  internals.invoke = async (command, args) => {
    const result = await plainInvoke(command, args);
    if (command === 'codex_chat_send') return answer(args);
    if (command === 'novo_account_status') return { state: 'demo', authorization: null, revocationPending: false };
    if (command === 'companion_context_folders_list' || command === 'project_work_runtimes') return [];
    return result;
  };
});
afterEach(async () => {
  view?.dispose?.();
  view = null;
  await flush();
  internals.invoke = plainInvoke;
  State.settings = { ...DEFAULT_SETTINGS };
  State.chatHistory = [];
  State.droppedFile = null;
});

test('actual Companion chat selects Codex without Novo account, API key or account history', async () => {
  State.droppedFile = { name: 'private.txt', path: 'C:\\private\\private.txt' };
  view = buildPrompt(() => {});
  await flush();
  view.sync();
  assert.equal(view.el.dataset.backend, 'codex');
  assert.match(view.el.textContent, /separate from your Novo history/);
  assert.match(view.el.textContent, /no compartido/);
  const input = view.el.querySelector('.chat-input');
  input.value = 'Answer this question';
  view.el.querySelector('.send-btn').fire('click');
  await flush();
  assert.deepEqual(sent('codex_chat_send'), [{ query: 'Answer this question' }]);
  for (const command of ['novo_account_status', 'novo_chat_start', 'chat_send', 'chat_models', 'secret_present']) assert.equal(sent(command).length, 0, command);
  assert.equal(State.chatHistory.length, 2);
  assert.match(view.el.textContent, /Local Codex answer/);
  assert.doesNotMatch(view.el.textContent, /private Novo account history/);
});

test('switching back to Novo cancels local work and ignores late Codex responses', async () => {
  let finish;
  answer = () => new Promise(resolve => { finish = resolve; });
  view = buildPrompt(() => {});
  await flush();
  view.el.querySelector('.chat-input').value = 'Old local question';
  view.el.querySelector('.send-btn').fire('click');
  await flush();
  State.settings.chatProvider = 'anthropic';
  view.sync();
  await flush();
  assert.equal(view.el.dataset.backend, 'novo');
  assert.ok(sent('codex_chat_reset').length >= 2);
  assert.equal(sent('novo_account_status').length, 1);
  finish({ text: 'Late answer must stay out' });
  await flush();
  assert.doesNotMatch(view.el.textContent, /Late answer|Old local question/);
  assert.deepEqual(State.chatHistory, []);
  State.settings.chatProvider = 'codex';
  view.sync();
  await flush();
  assert.equal(view.el.dataset.backend, 'codex');
  assert.doesNotMatch(view.el.textContent, /Late answer|Old local question/);
});

test('Assistant settings exposes an explicit account or ChatGPT plan choice', async () => {
  let saves = 0;
  const settings = { ...DEFAULT_SETTINGS };
  view = novoChatSection(settings, async () => { saves++; });
  await flush();
  const source = view.el.find('SELECT').find(element => element.getAttribute('aria-label') === 'Response source');
  assert.ok(source);
  assert.deepEqual(source.children.map(option => option.textContent), ['Novo account', 'ChatGPT Codex']);
  source.value = 'codex';
  source.fire('change');
  await flush();
  assert.equal(settings.chatProvider, 'codex');
  assert.equal(saves, 1);
  assert.match(view.el.textContent, /separate from your Novo history/);
  source.value = 'novo';
  source.fire('change');
  await flush();
  assert.equal(settings.chatProvider, 'anthropic');
});

test('Codex dictation fills the draft and never submits automatically', async () => {
  const previous = globalThis.SpeechRecognition;
  let recognition;
  globalThis.SpeechRecognition = class {
    constructor() { recognition = this; }
    start() {}
    stop() { this.onend?.(); }
    abort() { this.onend?.(); }
  };
  try {
    State.settings.voiceCloudConsent = true;
    State.settings.voiceInputMode = 'cloud';
    view = buildPrompt(() => {});
    await flush();
    const input = view.el.querySelector('.chat-input');
    input.value = 'Ayúdame';
    view.el.querySelector('.novo-voice-button').fire('click');
    recognition.onresult({ results: [{ 0: { transcript: ' con Novo' } }] });
    assert.equal(input.value, 'Ayúdame con Novo');
    assert.equal(sent('codex_chat_send').length, 0);
    assert.equal(recognition.lang, 'es-BO');
    emit('settings-changed', { voiceCloudConsent: false });
    assert.equal(view.el.querySelector('.novo-chat-body').classList.contains('voice-listening'), false);
  } finally {
    if (previous) globalThis.SpeechRecognition = previous;
    else delete globalThis.SpeechRecognition;
  }
});

test('Assistant settings keeps cloud speech consent off until opted in', async () => {
  const settings = { ...DEFAULT_SETTINGS };
  let saves = 0;
  view = novoChatSection(settings, async () => { saves++; });
  try {
    const consent = view.el.find('INPUT').find(element => element.getAttribute('aria-description')?.includes('speech service may process audio'));
    assert.ok(consent);
    assert.equal(Boolean(consent.checked), false);
    consent.checked = true;
    consent.fire('change');
    await flush();
    assert.equal(settings.voiceCloudConsent, true);
    assert.equal(saves, 1);
  } finally {
    view.dispose();
    view = null;
  }
});

test('Assistant settings default to local voice and require separate consent for connected speech', async () => {
  const settings = { ...DEFAULT_SETTINGS };
  let saves = 0;
  view = novoChatSection(settings, async () => { saves++; });
  try {
    const mode = view.el.find('SELECT').find(element => element.getAttribute('aria-label') === 'Voice input');
    assert.ok(mode);
    assert.equal(mode.value, 'local');
    assert.equal(view.el.textContent.includes('only when you press the microphone'), true);
    assert.equal(Boolean(view.el.find('INPUT').find(element => element.getAttribute('aria-description')?.includes('speech service may process audio')).checked), false);
    mode.value = 'cloud';
    mode.fire('change');
    await flush();
    assert.equal(settings.voiceInputMode, 'cloud');
    assert.equal(saves, 1);
    assert.equal(view.el.textContent.includes('speech service may process audio outside Novo'), true);
    assert.equal(Boolean(view.el.find('INPUT').find(element => element.getAttribute('aria-description')?.includes('speech service may process audio')).checked), false);
  } finally {
    view.dispose();
    view = null;
  }
});

test('local dictation language is explicit and a failed save restores the prior choice', async () => {
  const settings = { ...DEFAULT_SETTINGS };
  let fail = false;
  view = novoChatSection(settings, async () => { if (fail) throw new Error('offline'); });
  const language = view.el.find('SELECT').find(element => element.getAttribute('aria-label') === 'Idioma del dictado local');
  assert.ok(language);
  assert.equal(language.value, 'auto');
  language.value = 'es'; language.fire('change'); await flush();
  assert.equal(settings.voiceInputLanguage, 'es');
  fail = true;
  language.value = 'en'; language.fire('change'); await flush();
  assert.equal(settings.voiceInputLanguage, 'es');
  assert.equal(language.value, 'es');
});

test('local dictation language help explains Auto latency and is announced by its selector', async () => {
  const settings = { ...DEFAULT_SETTINGS };
  let saves = 0;
  view = novoChatSection(settings, async () => { saves++; });
  await flush();
  const language = view.el.find('SELECT').find(element => element.getAttribute('aria-label') === 'Idioma del dictado local');
  const help = view.el.find('P').find(element => element.getAttribute('id') === 'novo-local-dictation-language-help');
  assert.ok(language);
  assert.ok(help);
  assert.equal(language.getAttribute('aria-describedby'), 'novo-local-dictation-language-help');
  assert.notEqual(help.hidden, true);
  assert.match(help.textContent, /Automatic language detection can take longer/);
  assert.equal(settings.voiceInputLanguage, 'auto');
  assert.equal(saves, 0);
  const { lookup } = await import('../src/i18n/i18n.ts');
  assert.match(lookup('Automatic language detection can take longer. If you dictate in Spanish, choose Español to skip that detection. Your transcript stays in the draft until you send it.', 'es'), /La detección automática del idioma puede tardar más/);

  const mode = view.el.find('SELECT').find(element => element.getAttribute('aria-label') === 'Voice input');
  mode.value = 'off'; mode.fire('change'); await flush();
  assert.equal(help.parentNode.hidden, true);
  assert.equal(settings.voiceInputLanguage, 'auto');
});
