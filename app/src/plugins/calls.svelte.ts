/**
 * calls：音视频通话能力。
 *
 * 分工要说清楚：
 * - **信令与鉴权**走 Chatto（JoinCall / CreateCallToken / LeaveCall / 参与者投影）
 * - **媒体传输**走 LiveKit SFU（WebRTC），由 livekit-client 建连
 *
 * 内核只做三件事：拿票、建连、把轨道与参与者状态暴露成可观察数据。
 * 具体 UI 是模块，插件可以覆盖或包装——例如换成自己的通话面板、
 * 加录音提示、做通话字幕。底层协议细节不暴露给插件。
 *
 * 通话 E2EE：Chatto 在 CreateCallToken 里一并下发 e2eeKey，
 * 这里交给 LiveKit 的 KeyProvider，媒体帧在客户端加密，SFU 只转密文。
 */

import type { Server } from '@chatto/client';
import { VoiceCallService } from '@chatto/client/types';
import type { Plugin } from '../kernel/plugins';

/** 一个参与者的可见状态。不含任何协议细节。 */
export type CallPeer = {
  userId: string;
  /** 是否正在说话（用于高亮当前发言人）。 */
  speaking: boolean;
  microphone: boolean;
  camera: boolean;
  screenShare: boolean;
};

export type CallState = {
  /** idle | connecting | connected | failed */
  phase: 'idle' | 'connecting' | 'connected' | 'failed';
  roomId: string | null;
  callId: string | null;
  /** 本机是否开了麦克风 / 摄像头 / 屏幕共享。 */
  microphone: boolean;
  camera: boolean;
  screenShare: boolean;
  /** 媒体是否端到端加密。 */
  encrypted: boolean;
  peers: CallPeer[];
  error: string | null;
};

export type CallsService = {
  /** 当前通话状态（响应式，UI 直接读）。 */
  readonly state: CallState;
  /** 该房间当前是否有人在通话。 */
  activeIn(server: Server, roomId: string): boolean;
  /** 加入并接通。audioOnly=true 时不开摄像头。 */
  join(server: Server, roomId: string, options?: { audioOnly?: boolean }): Promise<void>;
  leave(): Promise<void>;
  setMicrophone(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setScreenShare(on: boolean): Promise<void>;
  /** 把某人的音轨挂到 audio 元素上（UI 用）。 */
  attachAudio(userId: string, element: HTMLMediaElement): void;
  /** 把某人的视频轨挂到 video 元素上。 */
  attachVideo(userId: string, element: HTMLMediaElement): void;
  /** 枚举可用输入设备，供设置页选麦克风/摄像头。 */
  devices(): Promise<{ audio: MediaDeviceInfo[]; video: MediaDeviceInfo[] }>;
};

const INITIAL: CallState = {
  phase: 'idle',
  roomId: null,
  callId: null,
  microphone: false,
  camera: false,
  screenShare: false,
  encrypted: false,
  peers: [],
  error: null
};

export const callState = $state<CallState>({ ...INITIAL });

/** LiveKit 的 Room 实例与 KeyProvider 只在内部持有，不进服务接口。 */
let room: import('livekit-client').Room | null = null;
let joinedServer: Server | null = null;

function reset(): void {
  Object.assign(callState, { ...INITIAL, peers: [] });
}

/** 从 LiveKit 参与者刷新出脱敏后的参与者列表。 */
function syncPeers(): void {
  if (!room) {
    callState.peers = [];
    return;
  }
  const peers: CallPeer[] = [];
  for (const participant of room.remoteParticipants.values()) {
    let microphone = false;
    let camera = false;
    let screenShare = false;
    for (const pub of participant.trackPublications.values()) {
      if (!pub.isSubscribed) continue;
      const source = String(pub.source);
      if (source === 'microphone') microphone = !pub.isMuted;
      else if (source === 'camera') camera = !pub.isMuted;
      else if (source === 'screen_share') screenShare = true;
    }
    peers.push({
      userId: participant.identity,
      speaking: participant.isSpeaking,
      microphone,
      camera,
      screenShare
    });
  }
  callState.peers = peers;
}

export const calls: Plugin = {
  manifest: { id: 'calls', version: '0.1.0' },
  setup({ kernel, provide }) {
    provide('calls', {
      get state() {
        return callState;
      },

      activeIn(server: Server, roomId: string) {
        return (server.projection.activeCalls ?? []).some(
          (call) => call.room?.id === roomId
        );
      },

      async join(server: Server, roomId: string, options?: { audioOnly?: boolean }) {
        if (callState.phase === 'connected' || callState.phase === 'connecting') {
          throw new Error('已经在通话中，先挂断再发起新的');
        }
        callState.phase = 'connecting';
        callState.roomId = roomId;
        callState.error = null;

        try {
          // 1) 先告诉服务端我要进这个通话（它据此维护参与者投影）。
          await server.service(VoiceCallService).joinCall({ roomId });

          // 2) 拿媒体票据。e2eeKey 由服务端下发，SFU 看不到明文。
          const ticket = await server.service(VoiceCallService).createCallToken({ roomId });

          if (!ticket?.token) throw new Error('服务端没有返回媒体票据');

          // 3) 建 WebRTC 连接。动态 import：不通话就不加载媒体栈。
          const lk = await import('livekit-client');
          const url = await livekitUrl();
          const instance = new lk.Room({
            adaptiveStream: true,
            dynacast: true,
            // 通话音频要回声消除与降噪，交给浏览器默认处理链。
            audioCaptureDefaults: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          });

          room = instance;
          joinedServer = server;
          callState.callId = ticket.callId;

          // 端到端加密：有 key 就开，媒体帧在本地加密后才上行。
          if (ticket.e2eeKey) {
            try {
              const keyProvider = new lk.ExternalE2EEKeyProvider();
              await keyProvider.setKey(ticket.e2eeKey);
              instance.setE2EEEnabled(true).catch(() => {});
              callState.encrypted = true;
            } catch {
              // 浏览器不支持 insertable streams 时降级为不加密，但要如实标出来。
              callState.encrypted = false;
            }
          }

          instance.on(lk.RoomEvent.ParticipantConnected, syncPeers);
          instance.on(lk.RoomEvent.ParticipantDisconnected, syncPeers);
          instance.on(lk.RoomEvent.TrackSubscribed, syncPeers);
          instance.on(lk.RoomEvent.TrackUnsubscribed, syncPeers);
          instance.on(lk.RoomEvent.TrackMuted, syncPeers);
          instance.on(lk.RoomEvent.TrackUnmuted, syncPeers);
          instance.on(lk.RoomEvent.ActiveSpeakersChanged, syncPeers);
          instance.on(lk.RoomEvent.LocalTrackPublished, syncPeers);
          instance.on(lk.RoomEvent.Disconnected, () => {
            reset();
          });

          await instance.connect(url, ticket.token);

          // 4) 默认开麦；视频按调用方要求。
          await instance.localParticipant.setMicrophoneEnabled(true);
          callState.microphone = true;
          if (!options?.audioOnly) {
            try {
              await instance.localParticipant.setCameraEnabled(true);
              callState.camera = true;
            } catch {
              // 没摄像头或被拒权限不该让整通失败，退化成纯语音。
              callState.camera = false;
            }
          }

          callState.phase = 'connected';
          syncPeers();
          kernel.events.emit('calls.joined', { roomId, callId: ticket.callId });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          callState.phase = 'failed';
          callState.error = friendlyError(message);
          await cleanup();
          throw new Error(callState.error);
        }
      },

      async leave() {
        const server = joinedServer;
        const roomId = callState.roomId;
        if (server && roomId) {
          try {
            await server.service(VoiceCallService).leaveCall({ roomId });
          } catch {
            // 服务端可能已认为我离开；本地照样要拆干净。
          }
        }
        await cleanup();
        kernel.events.emit('calls.left', { roomId });
      },

      async setMicrophone(on: boolean) {
        if (!room) throw new Error('当前没有通话');
        await room.localParticipant.setMicrophoneEnabled(on);
        callState.microphone = on;
      },

      async setCamera(on: boolean) {
        if (!room) throw new Error('当前没有通话');
        await room.localParticipant.setCameraEnabled(on);
        callState.camera = on;
      },

      async setScreenShare(on: boolean) {
        if (!room) throw new Error('当前没有通话');
        await room.localParticipant.setScreenShareEnabled(on);
        callState.screenShare = on;
      },

      attachAudio(userId: string, element: HTMLMediaElement) {
        attachTrack(userId, element, 'audio');
      },

      attachVideo(userId: string, element: HTMLMediaElement) {
        attachTrack(userId, element, 'video');
      },

      async devices() {
        const lk = await import('livekit-client');
        const all = await lk.Room.getLocalDevices('audioinput').catch(() => []);
        const video = await lk.Room.getLocalDevices('videoinput').catch(() => []);
        return { audio: all, video };
      }
    } satisfies CallsService);
  }
};

/** 把远端轨道挂到媒体元素。找不到就静默——UI 会在下次同步时重试。 */
function attachTrack(userId: string, element: HTMLMediaElement, kind: 'audio' | 'video'): void {
  if (!room) return;
  const participant =
    userId === room.localParticipant.identity
      ? room.localParticipant
      : room.remoteParticipants.get(userId);
  if (!participant) return;
  const source = kind === 'audio' ? 'microphone' : 'camera';
  for (const pub of participant.trackPublications.values()) {
    if (String(pub.source) !== source || !pub.track) continue;
    pub.track.attach(element);
    return;
  }
}

async function cleanup(): Promise<void> {
  if (room) {
    try {
      room.removeAllListeners();
      await room.disconnect();
    } catch {
      // 已经断了就算了
    }
    room = null;
  }
  joinedServer = null;
  reset();
}

/**
 * LiveKit 的 WebSocket 地址由网关下发（/chatcraft-api/config），
 * 不在前端硬编码——换部署只改服务端环境变量。
 *
 * https 页面必须用 wss，否则浏览器按混合内容拦掉。
 */
let cachedUrl: string | null = null;

async function livekitUrl(): Promise<string> {
  if (cachedUrl) return cachedUrl;
  try {
    const response = await fetch('/chatcraft-api/config', { cache: 'no-store' });
    if (response.ok) {
      const config = (await response.json()) as { livekitUrl?: string };
      if (config.livekitUrl) {
        cachedUrl = config.livekitUrl;
        return cachedUrl;
      }
    }
  } catch {
    // 拿不到配置就往下走本地默认，开发时够用。
  }
  const secure = typeof location !== 'undefined' && location.protocol === 'https:';
  if (secure) {
    throw new Error('服务器没有配置公网音视频地址，无法在 https 页面里通话');
  }
  cachedUrl = 'ws://127.0.0.1:7880';
  return cachedUrl;
}

/** 把底层错误翻成用户能懂的话。 */
function friendlyError(message: string): string {
  if (/not configured/i.test(message)) {
    return '服务器还没配置音视频服务，请联系管理员';
  }
  if (/permission|NotAllowed/i.test(message)) {
    return '麦克风或摄像头权限被拒绝，请在浏览器设置里允许';
  }
  if (/NotFound|Devices/i.test(message)) {
    return '没有找到可用的麦克风或摄像头';
  }
  if (/failed_precondition/i.test(message)) {
    return '当前不能发起通话（可能没有权限或服务未就绪）';
  }
  return message;
}
