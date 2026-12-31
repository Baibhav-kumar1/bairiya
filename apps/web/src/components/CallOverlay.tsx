import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  Phone,
  PhoneOff,
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  Maximize2,
  Minimize2,
  RefreshCw,
  Volume2,
  Wifi,
  ShieldCheck,
} from 'lucide-react';
import { Avatar } from './Brand';
import { apiFetch } from '../lib/api';
import { startIncomingRingtone, startRingbackTone, stopRingtone } from '../lib/sounds';
import type { IncomingCallEvent } from '../types';

export interface ActiveCallSession {
  callId: string;
  conversationId: string;
  callType: 'VOICE' | 'VIDEO';
  isGroup: boolean;
  direction: 'outgoing' | 'incoming';
  peerName: string;
  peerAvatar?: string | null;
  peerUserId?: string;
}

interface CallOverlayProps {
  socket: Socket | null;
  myUserId: string;
  incomingCall: IncomingCallEvent | null;
  activeCall: ActiveCallSession | null;
  onAcceptIncoming: () => void;
  onRejectIncoming: () => void;
  onEndCall: () => void;
}

export function CallOverlay({
  socket,
  myUserId,
  incomingCall,
  activeCall,
  onAcceptIncoming,
  onRejectIncoming,
  onEndCall,
}: CallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const mixCtxRef = useRef<AudioContext | null>(null);
  const micGainRef = useRef<GainNode | null>(null);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);
  const [callState, setCallState] = useState<'connecting' | 'connected' | 'reconnecting' | 'error'>('connecting');
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [sharingScreen, setSharingScreen] = useState(false);
  const [sharingTabAudio, setSharingTabAudio] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [qualityLabel, setQualityLabel] = useState<'Excellent' | 'Good' | 'Poor' | 'Checking'>('Checking');
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedSpeaker, setSelectedSpeaker] = useState('');
  const [mediaError, setMediaError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Play ringtone for incoming calls, update tab title, & auto-timeout after 45s (like WhatsApp)
  useEffect(() => {
    const prevTitle = document.title;
    if (incomingCall && !activeCall) {
      document.title = `Incoming ${incomingCall.callType === 'VIDEO' ? 'video' : 'voice'} call — Bairiya`;
      void startIncomingRingtone();
      const timeout = window.setTimeout(() => {
        onRejectIncoming();
      }, 45_000);
      return () => {
        window.clearTimeout(timeout);
        document.title = prevTitle;
        stopRingtone();
      };
    }
    if (activeCall && activeCall.direction === 'outgoing' && callState === 'connecting') {
      document.title = `Calling ${activeCall.peerName}... — Bairiya`;
      startRingbackTone();
      return () => {
        document.title = prevTitle;
        stopRingtone();
      };
    }
    stopRingtone();
    document.title = prevTitle;
    return undefined;
  }, [incomingCall, activeCall, callState, onRejectIncoming]);

  const cleanupMedia = useCallback(() => {
    stopRingtone();
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    mixCtxRef.current?.close().catch(() => {});
    mixCtxRef.current = null;
    micGainRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    setHasRemoteStream(false);
    setElapsedSec(0);
    setSharingScreen(false);
    setSharingTabAudio(false);
    setMediaError(null);
  }, []);

  const createPeerConnection = useCallback(
    async (call: ActiveCallSession, iceServers: RTCIceServer[]) => {
      const pc = new RTCPeerConnection({
        iceServers,
        iceCandidatePoolSize: 4,
        bundlePolicy: 'max-bundle',
      });
      pcRef.current = pc;

      pc.onicecandidate = (ev) => {
        if (ev.candidate && socket && call.peerUserId) {
          socket.emit('call:ice-candidate', {
            callId: call.callId,
            targetUserId: call.peerUserId,
            candidate: ev.candidate,
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (!stream) return;
        setHasRemoteStream(true);
        setCallState('connected');
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = stream;
        if (remoteAudioRef.current) remoteAudioRef.current.srcObject = stream;
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') setCallState('connected');
        else if (st === 'disconnected') {
          setCallState('reconnecting');
          pc.restartIce();
        } else if (st === 'failed') {
          setCallState('error');
        }
      };

      return pc;
    },
    [socket]
  );

  // Start WebRTC session when activeCall mounts (race-free ready -> offer -> answer + ICE buffering)
  useEffect(() => {
    if (!activeCall || !socket) return;
    let cancelled = false;
    let peerReady = false;
    let offerSent = false;
    const pendingIce: RTCIceCandidateInit[] = [];
    let pendingOffer: { fromUserId: string; sdp: RTCSessionDescriptionInit } | null = null;

    const flushIce = async (pc: RTCPeerConnection) => {
      while (pendingIce.length > 0) {
        const cand = pendingIce.shift()!;
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore stale ICE
        }
      }
    };

    const sendOfferIfReady = async () => {
      const pc = pcRef.current;
      if (cancelled || activeCall.direction !== 'outgoing' || !activeCall.peerUserId || !pc || !peerReady || offerSent) return;
      offerSent = true;
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('call:offer', {
        callId: activeCall.callId,
        targetUserId: activeCall.peerUserId,
        sdp: offer,
      });
    };

    const processOffer = async (data: { fromUserId: string; sdp: RTCSessionDescriptionInit }) => {
      const pc = pcRef.current;
      if (!pc) {
        pendingOffer = data;
        return;
      }
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      await flushIce(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('call:answer', { callId: activeCall.callId, targetUserId: data.fromUserId, sdp: answer });
    };

    const onReady = (data: { callId: string }) => {
      if (data.callId !== activeCall.callId) return;
      peerReady = true;
      void sendOfferIfReady();
    };

    const onOffer = async (data: { callId: string; fromUserId: string; sdp: RTCSessionDescriptionInit }) => {
      if (data.callId !== activeCall.callId) return;
      await processOffer({ fromUserId: data.fromUserId, sdp: data.sdp });
    };

    const onAnswer = async (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
      if (data.callId !== activeCall.callId || !pcRef.current) return;
      await pcRef.current.setRemoteDescription(new RTCSessionDescription(data.sdp));
      await flushIce(pcRef.current);
      setCallState('connected');
    };

    const onIce = async (data: { callId: string; candidate: RTCIceCandidateInit }) => {
      if (data.callId !== activeCall.callId) return;
      const pc = pcRef.current;
      if (!pc || !pc.remoteDescription) {
        pendingIce.push(data.candidate);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      } catch {
        // ignore stale ICE
      }
    };

    const onEnded = (data: { callId: string }) => {
      if (data.callId === activeCall.callId) {
        cleanupMedia();
        onEndCall();
      }
    };

    const onOnline = () => {
      if (pcRef.current && pcRef.current.connectionState !== 'connected') {
        setCallState('reconnecting');
        pcRef.current.restartIce();
      }
    };

    // Register signaling listeners BEFORE async getUserMedia so zero events are dropped
    socket.on('call:ready', onReady);
    socket.on('call:offer', onOffer);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice-candidate', onIce);
    socket.on('call:ended', onEnded);
    window.addEventListener('online', onOnline);

    (async () => {
      try {
        setCallState('connecting');
        const iceRes = await apiFetch<{ iceServers: RTCIceServer[] }>('/api/calls/ice-config');
        const constraints: MediaStreamConstraints = {
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: activeCall.callType === 'VIDEO' ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false,
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        if (localVideoRef.current) localVideoRef.current.srcObject = stream;

        if (navigator.mediaDevices.enumerateDevices) {
          const devs = await navigator.mediaDevices.enumerateDevices();
          setAudioOutputs(devs.filter((d) => d.kind === 'audiooutput'));
        }

        const pc = await createPeerConnection(activeCall, iceRes.iceServers);
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));

        if (activeCall.isGroup) {
          socket.emit('call:group:join', { callId: activeCall.callId, conversationId: activeCall.conversationId });
        }

        if (activeCall.direction === 'incoming' && activeCall.peerUserId) {
          socket.emit('call:ready', { callId: activeCall.callId, targetUserId: activeCall.peerUserId });
          if (pendingOffer) {
            const buffered = pendingOffer;
            pendingOffer = null;
            await processOffer(buffered);
          }
        } else if (activeCall.direction === 'outgoing') {
          await sendOfferIfReady();
        }
      } catch (err) {
        setMediaError(err instanceof Error ? err.message : 'Camera or microphone access denied.');
        setCallState('error');
      }
    })();

    return () => {
      cancelled = true;
      socket.off('call:ready', onReady);
      socket.off('call:offer', onOffer);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice-candidate', onIce);
      socket.off('call:ended', onEnded);
      window.removeEventListener('online', onOnline);
      if (activeCall.isGroup) {
        socket.emit('call:group:leave', { callId: activeCall.callId });
      }
      cleanupMedia();
    };
  }, [activeCall, socket, myUserId, cleanupMedia, createPeerConnection, onEndCall]);

  // Call duration timer
  useEffect(() => {
    if (!activeCall || callState !== 'connected') return;
    const t = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [activeCall, callState]);

  // Network quality monitor via RTCPeerConnection.getStats()
  useEffect(() => {
    if (!activeCall || !pcRef.current) return;
    const t = setInterval(async () => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        const stats = await pc.getStats();
        let rttMs = 0;
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.currentRoundTripTime) {
            rttMs = report.currentRoundTripTime * 1000;
          }
        });
        if (rttMs > 0) {
          setQualityLabel(rttMs < 100 ? 'Excellent' : rttMs < 250 ? 'Good' : 'Poor');
        }
      } catch {
        // ignore
      }
    }, 3000);
    return () => clearInterval(t);
  }, [activeCall, callState]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (micGainRef.current) {
      // When mixing mic + shared tab audio, mute only the mic so tab audio keeps playing!
      micGainRef.current.gain.value = next ? 0 : 1;
    } else {
      localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    }
  };

  const toggleCamera = () => {
    const next = !camOff;
    setCamOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
  };

  const switchCamera = async () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextMode);
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextMode } });
      const newTrack = newStream.getVideoTracks()[0];
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      localStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      if (localVideoRef.current) localVideoRef.current.srcObject = newStream;
    } catch {
      // single camera device
    }
  };

  const stopScreenShare = useCallback(async () => {
    const pc = pcRef.current;
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;

    if (mixCtxRef.current) {
      await mixCtxRef.current.close().catch(() => {});
      mixCtxRef.current = null;
      micGainRef.current = null;
    }

    // Restore original microphone audio track cleanly
    const micTrack = localStreamRef.current?.getAudioTracks()[0];
    if (pc && micTrack) {
      micTrack.enabled = !muted;
      const audioSender = pc.getSenders().find((s) => s.track?.kind === 'audio');
      if (audioSender) await audioSender.replaceTrack(micTrack).catch(() => {});
    }

    // Restore camera video track
    if (pc && activeCall?.callType === 'VIDEO') {
      const existingCam = localStreamRef.current?.getVideoTracks()[0];
      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender) {
        if (existingCam && existingCam.readyState === 'live') {
          existingCam.enabled = !camOff;
          await videoSender.replaceTrack(existingCam).catch(() => {});
        } else {
          try {
            const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
            const camTrack = camStream.getVideoTracks()[0];
            if (camTrack) {
              await videoSender.replaceTrack(camTrack);
              if (localVideoRef.current) localVideoRef.current.srcObject = camStream;
            }
          } catch {
            // camera unavailable
          }
        }
      }
    }

    setSharingScreen(false);
    setSharingTabAudio(false);
  }, [activeCall, camOff, muted]);

  const toggleScreenShare = async () => {
    const pc = pcRef.current;
    if (!pc) return;
    if (sharingScreen) {
      await stopScreenShare();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      screenStreamRef.current = display;
      const screenVideoTrack = display.getVideoTracks()[0];
      const screenAudioTrack = display.getAudioTracks()[0];

      const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (videoSender && screenVideoTrack) {
        await videoSender.replaceTrack(screenVideoTrack);
      }

      // Mix microphone + shared tab audio into the single WebRTC audio sender (zero renegotiation!)
      if (screenAudioTrack) {
        const audioSender = pc.getSenders().find((s) => s.track?.kind === 'audio');
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (audioSender && AudioCtx) {
          const ctx = new AudioCtx();
          mixCtxRef.current = ctx;
          const dest = ctx.createMediaStreamDestination();

          // Tab / system audio source
          const tabSource = ctx.createMediaStreamSource(new MediaStream([screenAudioTrack]));
          const tabGain = ctx.createGain();
          tabGain.gain.value = 1;
          tabSource.connect(tabGain).connect(dest);

          // Microphone audio source (independently mutable via micGainRef)
          const micTrack = localStreamRef.current?.getAudioTracks()[0];
          if (micTrack) {
            micTrack.enabled = true;
            const micSource = ctx.createMediaStreamSource(new MediaStream([micTrack]));
            const micGain = ctx.createGain();
            micGain.gain.value = muted ? 0 : 1;
            micGainRef.current = micGain;
            micSource.connect(micGain).connect(dest);
          }

          const mixedTrack = dest.stream.getAudioTracks()[0];
          if (mixedTrack) {
            await audioSender.replaceTrack(mixedTrack);
          }
        }
        setSharingTabAudio(true);
      } else {
        setSharingTabAudio(false);
      }

      setSharingScreen(true);
      if (screenVideoTrack) {
        screenVideoTrack.onended = () => {
          void stopScreenShare();
        };
      }
    } catch {
      // cancelled by user
    }
  };

  const changeSpeaker = async (deviceId: string) => {
    setSelectedSpeaker(deviceId);
    const el = (remoteAudioRef.current || remoteVideoRef.current) as (HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (el?.setSinkId) {
      await el.setSinkId(deviceId).catch(() => {});
    }
  };

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement && containerRef.current) {
      await containerRef.current.requestFullscreen().catch(() => {});
      setFullscreen(true);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      setFullscreen(false);
    }
  };

  const hangup = () => {
    if (activeCall && socket) {
      socket.emit('call:hangup', { callId: activeCall.callId, conversationId: activeCall.conversationId });
    }
    cleanupMedia();
    onEndCall();
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // Incoming Call Modal
  if (incomingCall && !activeCall) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4">
        <div className="w-full max-w-sm rounded-3xl bg-[#0f181d] border border-white/10 p-8 text-center shadow-2xl">
          <div className="inline-flex items-center gap-1.5 text-xs text-brand-400 bg-brand-500/10 px-3 py-1 rounded-full mb-5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>DTLS-SRTP Encrypted {incomingCall.callType === 'VIDEO' ? 'Video' : 'Voice'} Call</span>
          </div>
          <div className="flex justify-center mb-4 relative">
            <div className="absolute w-24 h-24 rounded-full bg-brand-500/20 animate-ping" />
            <Avatar name={incomingCall.caller.displayName} src={incomingCall.caller.avatarUrl} size="xl" />
          </div>
          <h3 className="text-xl font-semibold text-white">{incomingCall.caller.displayName}</h3>
          <p className="text-sm text-slate-400 mt-1">
            @{incomingCall.caller.username}
            {incomingCall.isGroup && incomingCall.conversationTitle ? ` · ${incomingCall.conversationTitle}` : ''}
          </p>
          <div className="flex items-center justify-center gap-6 mt-8">
            <button
              onClick={onRejectIncoming}
              className="w-14 h-14 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg transition"
              title="Decline"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              onClick={onAcceptIncoming}
              className="w-14 h-14 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center shadow-lg transition animate-pulse"
              title="Accept"
            >
              {incomingCall.callType === 'VIDEO' ? <Video className="w-6 h-6" /> : <Phone className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeCall) return null;

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-[#070d10] flex flex-col justify-between p-4 sm:p-6"
    >
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top status bar */}
      <div className="flex items-center justify-between z-10">
        <div className="flex items-center gap-3">
          <Avatar name={activeCall.peerName} src={activeCall.peerAvatar} size="sm" />
          <div>
            <h3 className="text-white font-semibold leading-tight">{activeCall.peerName}</h3>
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" /> Encrypted
              </span>
              <span>·</span>
              <span>
                {callState === 'connected'
                  ? formatTimer(elapsedSec)
                  : callState === 'reconnecting'
                    ? 'Reconnecting...'
                    : callState === 'error'
                      ? 'Connection issue'
                      : 'Ringing / Connecting...'}
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {sharingScreen && (
            <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-brand-500/20 text-brand-300 border border-brand-500/30">
              <MonitorUp className="w-3.5 h-3.5" />
              {sharingTabAudio ? 'Screen + Tab Audio' : 'Screen (No Tab Audio)'}
            </span>
          )}
          <span
            className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-white/10 ${
              qualityLabel === 'Excellent'
                ? 'text-emerald-400'
                : qualityLabel === 'Good'
                  ? 'text-amber-400'
                  : qualityLabel === 'Poor'
                    ? 'text-rose-400'
                    : 'text-slate-300'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            {qualityLabel}
          </span>
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-full bg-white/10 text-white hover:bg-white/20 transition"
            title="Fullscreen"
          >
            {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main media stage */}
      <div className="relative flex-1 my-4 rounded-3xl overflow-hidden bg-[#0e171c] border border-white/10 flex items-center justify-center">
        {activeCall.callType === 'VIDEO' ? (
          <>
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={`w-full h-full object-cover ${hasRemoteStream ? 'opacity-100' : 'opacity-0'}`}
            />
            {!hasRemoteStream && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-center px-6">
                <Avatar name={activeCall.peerName} src={activeCall.peerAvatar} size="xl" />
                <p className="text-slate-300 text-sm">
                  {mediaError || (callState === 'connecting' ? 'Waiting for peer to join encrypted video stream...' : 'Establishing peer-to-peer connection...')}
                </p>
              </div>
            )}
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="absolute bottom-4 right-4 w-32 sm:w-44 aspect-video rounded-2xl object-cover border border-white/20 shadow-xl bg-black"
            />
          </>
        ) : (
          <div className="flex flex-col items-center gap-4 text-center px-6">
            <div className={`relative ${callState === 'connecting' ? 'animate-pulse' : ''}`}>
              <Avatar name={activeCall.peerName} src={activeCall.peerAvatar} size="xl" />
            </div>
            <h2 className="text-2xl font-semibold text-white">{activeCall.peerName}</h2>
            <p className="text-sm text-slate-400">
              {mediaError || (callState === 'connected' ? `Voice call active · ${formatTimer(elapsedSec)}` : 'Calling securely via WebRTC...')}
            </p>
          </div>
        )}
      </div>

      {/* Control dock */}
      <div className="flex flex-wrap items-center justify-center gap-3 z-10">
        <button
          onClick={toggleMute}
          className={`w-12 h-12 rounded-full flex items-center justify-center transition ${
            muted ? 'bg-rose-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
          }`}
          title={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
        </button>

        {activeCall.callType === 'VIDEO' && (
          <>
            <button
              onClick={toggleCamera}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition ${
                camOff ? 'bg-rose-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title={camOff ? 'Turn camera on' : 'Turn camera off'}
            >
              {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
            </button>
            <button
              onClick={switchCamera}
              className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition"
              title="Switch camera"
            >
              <RefreshCw className="w-5 h-5" />
            </button>
            <button
              onClick={toggleScreenShare}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition ${
                sharingScreen ? 'bg-brand-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
              title="Share screen"
            >
              <MonitorUp className="w-5 h-5" />
            </button>
          </>
        )}

        {audioOutputs.length > 0 && (
          <div className="inline-flex items-center gap-1.5 bg-white/10 rounded-full px-3 h-12 text-white">
            <Volume2 className="w-4 h-4 text-slate-300" />
            <select
              value={selectedSpeaker}
              onChange={(e) => changeSpeaker(e.target.value)}
              className="bg-transparent text-xs outline-none max-w-[120px]"
            >
              <option value="" className="text-black">Default Speaker</option>
              {audioOutputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId} className="text-black">
                  {d.label || 'Audio Output'}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          onClick={hangup}
          className="px-6 h-12 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-medium inline-flex items-center gap-2 shadow-lg transition"
        >
          <PhoneOff className="w-5 h-5" />
          End
        </button>
      </div>
    </div>
  );
}
