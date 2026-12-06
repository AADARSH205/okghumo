import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CustomerReceptionist from '../components/CustomerReceptionist';

const sdk = vi.hoisted(() => ({
  callbacks: new Map<string, (...args: unknown[]) => void>(),
  on: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  setMuted: vi.fn(),
  created: vi.fn(),
}));
const replies = vi.hoisted(() => ({
  startVoiceSession: vi.fn(),
  voiceCall: vi.fn(),
}));

vi.mock('@vapi-ai/web', () => ({
  default: {
    default: class {
      constructor(...args: unknown[]) { sdk.created(...args); }
      on = sdk.on;
      start = sdk.start;
      stop = sdk.stop;
      setMuted = sdk.setMuted;
    },
  },
}));

vi.mock('../api', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api')>();
  return {
    ...original,
    api: {
      ...original.api,
      ...replies,
      voiceReadiness: vi.fn().mockResolvedValue({ mode: 'LIVE', vapi_configured: true }),
      whatsappReadiness: vi.fn().mockResolvedValue({}),
    },
  };
});

const ready = {
  session_id: 'SES_TEST',
  session_token: 'scoped-session-token',
  assistant_id: 'saved-assistant',
  public_token: 'public-jwt',
  variables: { okghumoLaunch: 'launch-reference' },
};
const getUserMedia = vi.fn();
const stopTrack = vi.fn();

function setUpTrack() {
  const track = Object.assign(new EventTarget(), { stop: stopTrack, readyState: 'live' });
  getUserMedia.mockResolvedValue({ getAudioTracks: () => [track], getTracks: () => [track] });
  return track;
}

async function enableConsent() {
  await screen.findByText('Vapi');
  const start = screen.getByRole('button', { name: 'Start voice call' });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /I consent to voice processing/i }));
  return start;
}

function emit(name: string, event?: unknown) {
  act(() => sdk.callbacks.get(name)?.(event));
}

beforeEach(() => {
  vi.clearAllMocks();
  sdk.callbacks.clear();
  sdk.on.mockImplementation((name: string, callback: (...args: unknown[]) => void) => sdk.callbacks.set(name, callback));
  sdk.start.mockResolvedValue({ id: 'call' });
  sdk.stop.mockResolvedValue(undefined);
  replies.startVoiceSession.mockResolvedValue(ready);
  replies.voiceCall.mockResolvedValue({ status: 'ENDED', transcript: 'Customer: Namaste' });
  vi.stubGlobal('RTCPeerConnection', class {});
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue([{ kind: 'audioinput', deviceId: 'headset', label: 'Travel headset' }]),
    },
  });
  setUpTrack();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

describe('Vapi voice receptionist', () => {
  it('starts a consented call using the selected microphone, then mutes, recovers and ends', async () => {
    render(<CustomerReceptionist />);
    fireEvent.change(screen.getByLabelText('Synthetic Caller'), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText('Guest Name'), { target: { value: 'Custom guest' } });
    fireEvent.change(screen.getByLabelText('Phone Number'), { target: { value: '+919812340000' } });
    const start = await enableConsent();
    fireEvent.click(screen.getByRole('button', { name: 'Hindi' }));
    expect(screen.getByRole('button', { name: 'Hindi' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(await screen.findByLabelText('Microphone device'), { target: { value: 'headset' } });
    fireEvent.click(start);
    await waitFor(() => expect(sdk.start).toHaveBeenCalledWith('saved-assistant', { variableValues: ready.variables }));
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'headset' }, echoCancellation: true } });
    expect(replies.startVoiceSession.mock.calls[0][0]).toEqual({
      consent_given: true, consent_lang: 'hindi', name: 'Custom guest', phone: '+919812340000',
    });
    expect(sdk.created.mock.calls[0][0]).toBe('public-jwt');
    emit('call-start');
    expect(screen.getByText('Listening')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mute mic' }));
    expect(sdk.setMuted).toHaveBeenCalledWith(true);
    expect(screen.getByText(/Mic muted/)).toBeInTheDocument();

    emit('message', { type: 'transcript', transcriptType: 'final', role: 'user', transcript: 'Namaste' });
    expect(screen.getByText('Processing…')).toBeInTheDocument();
    expect(screen.getByRole('log', { name: 'Live voice transcript' })).toHaveTextContent('Namaste');
    emit('speech-start');
    expect(screen.getByText('Speaking')).toBeInTheDocument();
    emit('message', { type: 'user-interrupted' });
    expect(screen.getByText('Listening')).toBeInTheDocument();
    emit('network-connection', { event: 'interrupted' });
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument();
    emit('network-connection', { event: 'connected' });
    expect(screen.getByText('Listening')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'End voice call' }));
    expect(screen.getByText('Call ended')).toBeInTheDocument();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sdk.stop).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Load saved transcript' }));
    expect(await screen.findByText('Customer: Namaste')).toBeInTheDocument();
    expect(replies.voiceCall).toHaveBeenCalledWith('SES_TEST', 'scoped-session-token', expect.any(AbortSignal));
    expect(screen.getByText('Vapi call ID call')).toBeInTheDocument();
  });

  it.each([
    ['NotAllowedError', /Microphone access was blocked/],
    ['NotFoundError', /No microphone was found/],
  ])('explains %s before requesting credentials', async (name, message) => {
    getUserMedia.mockRejectedValueOnce(new DOMException('Microphone error', name));
    render(<CustomerReceptionist />);
    fireEvent.click(await enableConsent());
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(replies.startVoiceSession).not.toHaveBeenCalled();
  });

  it('releases audio when the browser resolves permission after cancellation', async () => {
    let grant: (stream: object) => void = () => {};
    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const track = { stop: stopTrack, readyState: 'live' };
    render(<CustomerReceptionist />);
    fireEvent.click(await enableConsent());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel call' }));
    await act(async () => grant({ getTracks: () => [track], getAudioTracks: () => [track] }));
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(replies.startVoiceSession).not.toHaveBeenCalled();
  });

  it('ends the call and discards late SDK events after switching guest', async () => {
    render(<CustomerReceptionist />);
    fireEvent.click(await enableConsent());
    await waitFor(() => expect(sdk.start).toHaveBeenCalled());
    emit('call-start');
    fireEvent.change(screen.getByLabelText('Synthetic Caller'), { target: { value: '1' } });
    emit('message', { type: 'transcript', transcriptType: 'final', role: 'assistant', transcript: 'Previous guest data' });
    await waitFor(() => expect(sdk.stop).toHaveBeenCalled());
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Previous guest data')).not.toBeInTheDocument();
  });

  it('ignores a late saved transcript when a new call starts', async () => {
    let resolveTranscript: (call: { status: string; transcript: string }) => void = () => {};
    replies.voiceCall.mockImplementationOnce(() => new Promise((resolve) => { resolveTranscript = resolve; }));
    render(<CustomerReceptionist />);
    fireEvent.click(await enableConsent());
    await waitFor(() => expect(sdk.start).toHaveBeenCalled());
    emit('call-start');
    fireEvent.click(screen.getByRole('button', { name: 'End voice call' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load saved transcript' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start voice call' }));
    await act(async () => resolveTranscript({ status: 'ENDED', transcript: 'Data from the previous call' }));
    await waitFor(() => expect(sdk.start).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Data from the previous call')).not.toBeInTheDocument();
    expect(screen.queryByText('Loading transcript…')).not.toBeInTheDocument();
  });
});
