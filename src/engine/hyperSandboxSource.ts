/**
 * Canonical source for hyper-sandbox.js.
 * Implements HyperFrames-compatible deterministic timeline seeking,
 * chronological virtual clock & timers, Web Audio API capture & chunked offline PCM export,
 * .clip windowing, dictionary/array __timelines, zero-flash variable & element patching,
 * normalized hit-testing for Studio selection chrome, and WebGL/DOM render fences.
 */
export const HYPER_SANDBOX_SCRIPT = String.raw`(function () {
  if (window.__HYPERDROID__ && window.__HYPERDROID__.__initialized) return;

  var isNativeRender = Boolean(window.__HYPERDROID_NATIVE_RENDER__);
  var isAudioCapture = Boolean(window.__HYPERDROID_AUDIO_CAPTURE__);
  var initialDur = Number(window.__HYPERDROID_DURATION_SEC__);

  var nativeRAF = window.requestAnimationFrame.bind(window);
  var nativeCAF = window.cancelAnimationFrame.bind(window);
  var nativeSetTimeout = window.setTimeout.bind(window);
  var nativeClearTimeout = window.clearTimeout.bind(window);
  var nativeSetInterval = window.setInterval.bind(window);
  var nativeClearInterval = window.clearInterval.bind(window);
  var nativeDateNow = Date.now.bind(Date);
  var nativePerfNow = (window.performance && window.performance.now)
    ? window.performance.now.bind(window.performance)
    : function () { return nativeDateNow(); };

  var NativeAudioContext = window.AudioContext || window.webkitAudioContext || null;
  var NativeOfflineAudioContext = window.OfflineAudioContext || window.webkitOfflineAudioContext || null;

  var state = {
    initialized: true,
    deterministic: isNativeRender,
    seed: 0x1337BEEF,
    virtualTimeMs: 0,
    lastRafTimeMs: 0,
    fps: 30,
    totalDurationSec: (isFinite(initialDur) && initialDur >= 0.5) ? initialDur : 10,
    rafIdSeq: 1,
    timeoutIdSeq: 1,
    intervalIdSeq: 1,
    rafQueue: {},
    timeoutQueue: {},
    intervalQueue: {},
    glContexts: [],
    userSeekFns: [],
    userTimelines: [],
    detectedDurationSec: 0,
    lastError: null,
    selectedElementId: null,
    vignetteEl: null,
    audioContexts: [],
    audioRecordingMuted: false,
    pageLoaded: !(document && document.readyState && document.readyState !== 'complete'),
    pendingSeek: null,
    initialSeekDone: false
  };

  function logSandboxWarn(tag, err) {
    try {
      if (window.console && typeof window.console.warn === 'function') {
        window.console.warn('[HyperDroid Sandbox:' + tag + ']', err);
      }
    } catch (ignoreErr) {
      // Console unavailable
    }
  }

  // 1. Deterministic Mulberry32 PRNG
  var prngState = state.seed >>> 0;
  function mulberry32() {
    var t = (prngState += 0x6D2B79F5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  Math.random = function () {
    return mulberry32();
  };

  window.alert = function () {};
  window.confirm = function () { return true; };
  window.prompt = function (_, def) { return def || ''; };

  // 2. Track WebGL / WebGL2 contexts with preserveDrawingBuffer for deterministic capture
  var origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    var mergedAttrs = attrs;
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      mergedAttrs = Object.assign({ alpha: true }, attrs || {}, { preserveDrawingBuffer: true });
    }
    var ctx = origGetContext.call(this, type, mergedAttrs);
    if (ctx && (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl')) {
      if (state.glContexts.indexOf(ctx) === -1) {
        state.glContexts.push(ctx);
      }
    }
    return ctx;
  };

  // 3. Error Reporting
  function reportError(err, sourceTag) {
    var msg = err && err.message ? String(err.message) : String(err || 'Unknown sandbox error');
    var line = (err && err.lineno) ? Number(err.lineno) : 0;
    var col = (err && err.colno) ? Number(err.colno) : 0;
    state.lastError = { message: msg, line: line, column: col, source: sourceTag || 'runtime' };
    try {
      if (window.HyperDroidNative && typeof window.HyperDroidNative.onSandboxError === 'function') {
        window.HyperDroidNative.onSandboxError(msg, line, col, state.lastError.source);
      }
    } catch (nativeErr) {
      logSandboxWarn('nativeErrorBridge', nativeErr);
    }
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'HYPER_ERROR', payload: state.lastError }, '*');
      }
    } catch (postErr) {
      logSandboxWarn('parentPostError', postErr);
    }
  }

  window.addEventListener('error', function (ev) {
    reportError({
      message: ev.message || 'Script Error',
      lineno: ev.lineno || 0,
      colno: ev.colno || 0
    }, ev.filename || 'window.onerror');
  });

  window.addEventListener('unhandledrejection', function (ev) {
    var reason = ev.reason || {};
    reportError({
      message: reason.message || String(reason || 'Unhandled Promise Rejection'),
      lineno: reason.lineno || 0,
      colno: reason.colno || 0
    }, 'unhandledrejection');
  });

  // 4. Virtual Clock & Chronological Timers
  Date.now = function () {
    return state.deterministic ? Math.floor(state.virtualTimeMs) : nativeDateNow();
  };

  if (window.performance) {
    window.performance.now = function () {
      return state.deterministic ? state.virtualTimeMs : nativePerfNow();
    };
  }

  window.requestAnimationFrame = function (cb) {
    if (!state.deterministic) return nativeRAF(cb);
    var id = state.rafIdSeq++;
    state.rafQueue[id] = cb;
    return id;
  };

  window.cancelAnimationFrame = function (id) {
    if (!state.deterministic) return nativeCAF(id);
    delete state.rafQueue[id];
  };

  window.setTimeout = function (fn, delay) {
    if (!state.deterministic) return nativeSetTimeout.apply(window, arguments);
    var args = Array.prototype.slice.call(arguments, 2);
    var id = state.timeoutIdSeq++;
    var safeDelay = Math.max(0, Number(delay) || 0);
    state.timeoutQueue[id] = {
      id: id,
      fn: fn,
      args: args,
      triggerAtMs: state.virtualTimeMs + safeDelay
    };
    return id;
  };

  window.clearTimeout = function (id) {
    if (!state.deterministic) return nativeClearTimeout(id);
    delete state.timeoutQueue[id];
  };

  window.setInterval = function (fn, delay) {
    if (!state.deterministic) return nativeSetInterval.apply(window, arguments);
    var args = Array.prototype.slice.call(arguments, 2);
    var id = state.intervalIdSeq++;
    var safeInterval = Math.max(1, Number(delay) || 1);
    state.intervalQueue[id] = {
      id: id,
      fn: fn,
      args: args,
      intervalMs: safeInterval,
      triggerAtMs: state.virtualTimeMs + safeInterval
    };
    return id;
  };

  window.clearInterval = function (id) {
    if (!state.deterministic) return nativeClearInterval(id);
    delete state.intervalQueue[id];
  };

  function flushVirtualTimersChronological(targetMs) {
    var maxExecutions = 2048;
    var execCount = 0;

    while (execCount < maxExecutions) {
      var bestKind = null;
      var bestKey = null;
      var bestTime = targetMs + 0.0001;

      for (var tKey in state.timeoutQueue) {
        if (Object.prototype.hasOwnProperty.call(state.timeoutQueue, tKey)) {
          var tItem = state.timeoutQueue[tKey];
          if (tItem && tItem.triggerAtMs < bestTime) {
            bestTime = tItem.triggerAtMs;
            bestKind = 'timeout';
            bestKey = tKey;
          }
        }
      }

      for (var iKey in state.intervalQueue) {
        if (Object.prototype.hasOwnProperty.call(state.intervalQueue, iKey)) {
          var iItem = state.intervalQueue[iKey];
          if (iItem && iItem.triggerAtMs < bestTime) {
            bestTime = iItem.triggerAtMs;
            bestKind = 'interval';
            bestKey = iKey;
          }
        }
      }

      if (!bestKind || bestKey === null) break;

      execCount++;
      if (bestKind === 'timeout') {
        var timeoutItem = state.timeoutQueue[bestKey];
        delete state.timeoutQueue[bestKey];
        if (timeoutItem) {
          state.virtualTimeMs = Math.max(0, timeoutItem.triggerAtMs);
          if (typeof timeoutItem.fn === 'function') {
            try {
              timeoutItem.fn.apply(window, timeoutItem.args);
            } catch (err) {
              reportError(err, 'virtualTimeout');
            }
          }
        }
      } else {
        var intervalItem = state.intervalQueue[bestKey];
        if (intervalItem) {
          var fireMs = intervalItem.triggerAtMs;
          intervalItem.triggerAtMs = fireMs + intervalItem.intervalMs;
          state.virtualTimeMs = Math.max(0, fireMs);
          if (typeof intervalItem.fn === 'function') {
            try {
              intervalItem.fn.apply(window, intervalItem.args);
            } catch (err) {
              reportError(err, 'virtualInterval');
            }
          }
        }
      }
    }

    if (execCount >= maxExecutions) {
      reportError({ message: 'Virtual timer execution guard exceeded (' + maxExecutions + ' callbacks).' }, 'virtualTimers');
    }
    state.virtualTimeMs = targetMs;
  }

  function flushVirtualRAFs(targetMs) {
    var keys = Object.keys(state.rafQueue);
    if (keys.length === 0) return;
    var callbacks = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (state.rafQueue[k]) {
        callbacks.push(state.rafQueue[k]);
        delete state.rafQueue[k];
      }
    }
    for (var j = 0; j < callbacks.length; j++) {
      try {
        callbacks[j](targetMs);
      } catch (err) {
        reportError(err, 'virtualRAF');
      }
    }
  }

  // 5. Web Audio Virtual Capture Shim & Deterministic Offline Renderer
  function getCtxTimeSec(ctxObj) {
    return Math.max(0, state.virtualTimeMs / 1000);
  }

  function createVirtualAudioParam(ctxObj, defaultValue, minValue, maxValue) {
    var baseline = Number(defaultValue) || 0;
    var events = [];

    function pushEv(ev) {
      ev.seq = events.length;
      events.push(ev);
    }

    return {
      _defaultValue: baseline,
      _events: events,
      defaultValue: baseline,
      minValue: minValue !== undefined ? minValue : -3.4028235e38,
      maxValue: maxValue !== undefined ? maxValue : 3.4028235e38,
      get value() {
        return evaluateParamAt(this, getCtxTimeSec(ctxObj));
      },
      set value(v) {
        var num = Number(v);
        if (!isFinite(num)) return;
        baseline = num;
        var now = getCtxTimeSec(ctxObj);
        pushEv({ type: 'setValueAtTime', value: num, time: now });
      },
      setValueAtTime: function (value, startTime) {
        var v = Number(value);
        var t = Math.max(0, Number(startTime) || 0);
        if (isFinite(v)) pushEv({ type: 'setValueAtTime', value: v, time: t });
        return this;
      },
      linearRampToValueAtTime: function (value, endTime) {
        var v = Number(value);
        var t = Math.max(0, Number(endTime) || 0);
        if (isFinite(v)) pushEv({ type: 'linearRampToValueAtTime', value: v, time: t });
        return this;
      },
      exponentialRampToValueAtTime: function (value, endTime) {
        var v = Number(value);
        var t = Math.max(0, Number(endTime) || 0);
        if (isFinite(v) && v !== 0) pushEv({ type: 'exponentialRampToValueAtTime', value: v, time: t });
        return this;
      },
      setTargetAtTime: function (target, startTime, timeConstant) {
        var v = Number(target);
        var t = Math.max(0, Number(startTime) || 0);
        var tc = Math.max(0.0001, Number(timeConstant) || 0.01);
        if (isFinite(v)) pushEv({ type: 'setTargetAtTime', value: v, time: t, timeConstant: tc });
        return this;
      },
      setValueCurveAtTime: function (values, startTime, duration) {
        var t = Math.max(0, Number(startTime) || 0);
        var d = Math.max(0.0001, Number(duration) || 0.01);
        var copy = values ? Array.prototype.slice.call(values) : [];
        if (copy.length > 0) pushEv({ type: 'setValueCurveAtTime', values: copy, time: t, duration: d });
        return this;
      },
      cancelScheduledValues: function (cancelTime) {
        var ct = Math.max(0, Number(cancelTime) || 0);
        for (var i = events.length - 1; i >= 0; i--) {
          if (events[i].time >= ct) events.splice(i, 1);
        }
        return this;
      },
      cancelAndHoldAtTime: function (cancelTime) {
        var ct = Math.max(0, Number(cancelTime) || 0);
        var held = evaluateParamAt(this, ct);
        this.cancelScheduledValues(ct);
        pushEv({ type: 'setValueAtTime', value: held, time: ct });
        return this;
      }
    };
  }

  function sortParamEvents(events) {
    return events.slice().sort(function (a, b) {
      if (a.time !== b.time) return a.time - b.time;
      return (a.seq || 0) - (b.seq || 0);
    });
  }

  function evaluateParamAt(param, tSec) {
    var evs = sortParamEvents(param._events || []);
    var val = param._defaultValue;
    var lastTime = 0;

    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i];
      if (ev.type === 'linearRampToValueAtTime' || ev.type === 'exponentialRampToValueAtTime') {
        if (tSec <= ev.time) {
          if (ev.time <= lastTime) return ev.value;
          var frac = Math.max(0, Math.min(1, (tSec - lastTime) / (ev.time - lastTime)));
          if (ev.type === 'linearRampToValueAtTime') {
            return val + (ev.value - val) * frac;
          }
          if (val !== 0 && ev.value !== 0 && ((val > 0 && ev.value > 0) || (val < 0 && ev.value < 0))) {
            return val * Math.pow(ev.value / val, frac);
          }
          return val + (ev.value - val) * frac;
        }
        val = ev.value;
        lastTime = ev.time;
      } else if (ev.type === 'setTargetAtTime') {
        if (tSec < ev.time) break;
        var nextEvTime = (i + 1 < evs.length) ? evs[i + 1].time : Infinity;
        var dtEnd = Math.min(tSec, nextEvTime) - ev.time;
        var tc = Math.max(0.0001, ev.timeConstant || 0.01);
        val = ev.value + (val - ev.value) * Math.exp(-dtEnd / tc);
        lastTime = Math.min(tSec, nextEvTime);
        if (tSec <= nextEvTime) break;
      } else if (ev.type === 'setValueCurveAtTime') {
        if (tSec < ev.time) break;
        var endCurve = ev.time + ev.duration;
        var vals = ev.values || [val];
        if (tSec <= endCurve) {
          var cf = Math.max(0, Math.min(1, (tSec - ev.time) / Math.max(0.0001, ev.duration)));
          var pos = cf * (vals.length - 1);
          var i0 = Math.floor(pos);
          var i1 = Math.min(vals.length - 1, i0 + 1);
          return vals[i0] + (vals[i1] - vals[i0]) * (pos - i0);
        }
        val = vals[vals.length - 1];
        lastTime = endCurve;
      } else {
        // setValueAtTime
        if (ev.time > tSec) break;
        val = ev.value;
        lastTime = ev.time;
      }
    }
    return val;
  }

  function VirtualAudioContext(opts) {
    if (!(this instanceof VirtualAudioContext)) return new VirtualAudioContext(opts);
    var sr = (opts && opts.sampleRate && isFinite(opts.sampleRate)) ? Number(opts.sampleRate) : 48000;
    var ctxSelf = this;
    ctxSelf._sampleRate = sr;
    ctxSelf._nodes = [];
    ctxSelf._connections = [];
    ctxSelf._nodeSeq = 1;
    ctxSelf._destination = {
      _id: 'dest',
      _kind: 'destination',
      context: ctxSelf,
      maxChannelCount: 2,
      numberOfInputs: 1,
      numberOfOutputs: 0,
      connect: function () {},
      disconnect: function () {}
    };
  }

  Object.defineProperty(VirtualAudioContext.prototype, 'state', {
    get: function () { return 'running'; }
  });
  Object.defineProperty(VirtualAudioContext.prototype, 'sampleRate', {
    get: function () { return this._sampleRate; }
  });
  Object.defineProperty(VirtualAudioContext.prototype, 'currentTime', {
    get: function () { return getCtxTimeSec(this); }
  });
  Object.defineProperty(VirtualAudioContext.prototype, 'destination', {
    get: function () { return this._destination; }
  });

  VirtualAudioContext.prototype.resume = function () { return Promise.resolve(); };
  VirtualAudioContext.prototype.suspend = function () { return Promise.resolve(); };
  VirtualAudioContext.prototype.close = function () { return Promise.resolve(); };
  VirtualAudioContext.prototype.addEventListener = function () {};
  VirtualAudioContext.prototype.removeEventListener = function () {};

  VirtualAudioContext.prototype._registerNode = function (kind, props) {
    var ctxSelf = this;
    var node = Object.assign({
      _id: 'node-' + (ctxSelf._nodeSeq++),
      _kind: kind,
      context: ctxSelf,
      numberOfInputs: (kind === 'oscillator' || kind === 'bufferSource' || kind === 'constantSource') ? 0 : 1,
      numberOfOutputs: 1,
      connect: function (dest, outIdx, inIdx) {
        if (!dest) return dest;
        if (typeof dest._id === 'string') {
          var exists = ctxSelf._connections.some(function (c) {
            return c.from === node._id && c.to === dest._id;
          });
          if (!exists) {
            ctxSelf._connections.push({
              from: node._id,
              to: dest._id,
              outputIndex: Number(outIdx) || 0,
              inputIndex: Number(inIdx) || 0
            });
          }
        }
        return dest;
      },
      disconnect: function () {}
    }, props || {});
    ctxSelf._nodes.push(node);
    return node;
  };

  VirtualAudioContext.prototype.createGain = function () {
    return this._registerNode('gain', {
      gain: createVirtualAudioParam(this, 1.0, -3.4e38, 3.4e38)
    });
  };

  VirtualAudioContext.prototype.createOscillator = function () {
    var ctxSelf = this;
    var node = ctxSelf._registerNode('oscillator', {
      type: 'sine',
      frequency: createVirtualAudioParam(ctxSelf, 440, -24000, 24000),
      detune: createVirtualAudioParam(ctxSelf, 0, -12000, 12000),
      _periodicWave: null,
      _startTime: null,
      _stopTime: Infinity,
      setPeriodicWave: function (pw) { node._periodicWave = pw; },
      start: function (when) {
        if (state.audioRecordingMuted) return;
        var now = getCtxTimeSec(ctxSelf);
        var t = (when === undefined || when === null) ? now : Math.max(now, Number(when) || 0);
        if (node._startTime === null) node._startTime = t;
      },
      stop: function (when) {
        if (state.audioRecordingMuted) return;
        var now = getCtxTimeSec(ctxSelf);
        var t = (when === undefined || when === null) ? now : Math.max(0, Number(when) || 0);
        node._stopTime = Math.min(node._stopTime, Math.max(node._startTime || 0, t));
      }
    });
    return node;
  };

  VirtualAudioContext.prototype.createBuffer = function (channels, length, sampleRate) {
    var chCount = Math.max(1, Number(channels) || 1);
    var len = Math.max(1, Math.floor(Number(length) || 1));
    var sr = Number(sampleRate) || this._sampleRate;
    var data = [];
    for (var c = 0; c < chCount; c++) {
      data.push(new Float32Array(len));
    }
    return {
      numberOfChannels: chCount,
      length: len,
      sampleRate: sr,
      duration: len / sr,
      _channels: data,
      getChannelData: function (ch) {
        return data[ch] || data[0];
      },
      copyFromChannel: function (dest, ch, startInChannel) {
        var src = data[ch] || data[0];
        var offset = startInChannel || 0;
        for (var i = 0; i < dest.length && (offset + i) < src.length; i++) {
          dest[i] = src[offset + i];
        }
      },
      copyToChannel: function (src, ch, startInChannel) {
        var dst = data[ch] || data[0];
        var offset = startInChannel || 0;
        for (var i = 0; i < src.length && (offset + i) < dst.length; i++) {
          dst[offset + i] = src[i];
        }
      }
    };
  };

  VirtualAudioContext.prototype.createBufferSource = function () {
    var ctxSelf = this;
    var node = ctxSelf._registerNode('bufferSource', {
      buffer: null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      playbackRate: createVirtualAudioParam(ctxSelf, 1.0, 0, 1024),
      detune: createVirtualAudioParam(ctxSelf, 0, -12000, 12000),
      _startTime: null,
      _offset: 0,
      _playDuration: null,
      _stopTime: Infinity,
      start: function (when, offset, duration) {
        if (state.audioRecordingMuted) return;
        var now = getCtxTimeSec(ctxSelf);
        var t = (when === undefined || when === null) ? now : Math.max(now, Number(when) || 0);
        if (node._startTime === null) {
          node._startTime = t;
          node._offset = Math.max(0, Number(offset) || 0);
          if (duration !== undefined && duration !== null && isFinite(Number(duration))) {
            node._playDuration = Math.max(0, Number(duration));
            node._stopTime = Math.min(node._stopTime, t + node._playDuration);
          }
        }
      },
      stop: function (when) {
        if (state.audioRecordingMuted) return;
        var now = getCtxTimeSec(ctxSelf);
        var t = (when === undefined || when === null) ? now : Math.max(0, Number(when) || 0);
        node._stopTime = Math.min(node._stopTime, Math.max(node._startTime || 0, t));
      }
    });
    return node;
  };

  VirtualAudioContext.prototype.createConstantSource = function () {
    var ctxSelf = this;
    var node = ctxSelf._registerNode('constantSource', {
      offset: createVirtualAudioParam(ctxSelf, 1.0, -3.4e38, 3.4e38),
      _startTime: null,
      _stopTime: Infinity,
      start: function (when) {
        if (state.audioRecordingMuted) return;
        var now = getCtxTimeSec(ctxSelf);
        var t = (when === undefined || when === null) ? now : Math.max(now, Number(when) || 0);
        if (node._startTime === null) node._startTime = t;
      },
      stop: function (when) {
        if (state.audioRecordingMuted) return;
        var now = getCtxTimeSec(ctxSelf);
        var t = (when === undefined || when === null) ? now : Math.max(0, Number(when) || 0);
        node._stopTime = Math.min(node._stopTime, Math.max(node._startTime || 0, t));
      }
    });
    return node;
  };

  VirtualAudioContext.prototype.createBiquadFilter = function () {
    return this._registerNode('biquadFilter', {
      type: 'lowpass',
      frequency: createVirtualAudioParam(this, 350, 10, 24000),
      detune: createVirtualAudioParam(this, 0, -12000, 12000),
      Q: createVirtualAudioParam(this, 1, 0.0001, 1000),
      gain: createVirtualAudioParam(this, 0, -40, 40)
    });
  };

  VirtualAudioContext.prototype.createStereoPanner = function () {
    return this._registerNode('stereoPanner', {
      pan: createVirtualAudioParam(this, 0, -1, 1)
    });
  };

  VirtualAudioContext.prototype.createDynamicsCompressor = function () {
    return this._registerNode('compressor', {
      threshold: createVirtualAudioParam(this, -24, -100, 0),
      knee: createVirtualAudioParam(this, 30, 0, 40),
      ratio: createVirtualAudioParam(this, 12, 1, 20),
      attack: createVirtualAudioParam(this, 0.003, 0, 1),
      release: createVirtualAudioParam(this, 0.25, 0, 1)
    });
  };

  VirtualAudioContext.prototype.createDelay = function (maxDelayTime) {
    return this._registerNode('delay', {
      _maxDelayTime: Math.max(0.01, Number(maxDelayTime) || 1.0),
      delayTime: createVirtualAudioParam(this, 0, 0, Math.max(0.01, Number(maxDelayTime) || 1.0))
    });
  };

  VirtualAudioContext.prototype.createWaveShaper = function () {
    return this._registerNode('waveShaper', { curve: null, oversample: 'none' });
  };

  VirtualAudioContext.prototype.createAnalyser = function () {
    return this._registerNode('analyser', {
      fftSize: 2048,
      frequencyBinCount: 1024,
      minDecibels: -100,
      maxDecibels: -30,
      smoothingTimeConstant: 0.8,
      getByteFrequencyData: function () {},
      getByteTimeDomainData: function () {},
      getFloatFrequencyData: function () {},
      getFloatTimeDomainData: function () {}
    });
  };

  VirtualAudioContext.prototype.createChannelSplitter = function () {
    return this._registerNode('passthrough', {});
  };

  VirtualAudioContext.prototype.createChannelMerger = function () {
    return this._registerNode('passthrough', {});
  };

  VirtualAudioContext.prototype.createPeriodicWave = function (real, imag, constraints) {
    return { _real: real, _imag: imag, _constraints: constraints };
  };

  VirtualAudioContext.prototype.decodeAudioData = function (arrayBuffer, onSuccess, onError) {
    if (NativeOfflineAudioContext) {
      try {
        var tmp = new NativeOfflineAudioContext(2, 128, this._sampleRate);
        return tmp.decodeAudioData(arrayBuffer, onSuccess, onError);
      } catch (err) {
        if (typeof onError === 'function') onError(err);
        return Promise.reject(err);
      }
    }
    var emptyBuf = this.createBuffer(2, 1, this._sampleRate);
    if (typeof onSuccess === 'function') onSuccess(emptyBuf);
    return Promise.resolve(emptyBuf);
  };

  if (isAudioCapture) {
    var WrappedAudioContext = function (opts) {
      var inst = new VirtualAudioContext(opts);
      state.audioContexts.push(inst);
      return inst;
    };
    WrappedAudioContext.prototype = VirtualAudioContext.prototype;
    window.AudioContext = WrappedAudioContext;
    window.webkitAudioContext = WrappedAudioContext;
  }

  function applyParamScheduleToNative(nativeParam, virtParam, winStartSec, chunkDurSec) {
    if (!nativeParam || !virtParam) return;
    var baseVal = evaluateParamAt(virtParam, winStartSec);
    if (nativeParam.minValue !== undefined) {
      baseVal = Math.max(nativeParam.minValue, Math.min(nativeParam.maxValue, baseVal));
    }
    nativeParam.setValueAtTime(baseVal, 0);

    var evs = sortParamEvents(virtParam._events || []);
    for (var i = 0; i < evs.length; i++) {
      var ev = evs[i];
      var relT = ev.time - winStartSec;
      if (relT < 0) continue;
      if (relT > chunkDurSec + 0.05 && ev.type !== 'linearRampToValueAtTime' && ev.type !== 'exponentialRampToValueAtTime') {
        continue;
      }
      try {
        if (ev.type === 'setValueAtTime') {
          nativeParam.setValueAtTime(ev.value, relT);
        } else if (ev.type === 'linearRampToValueAtTime') {
          nativeParam.linearRampToValueAtTime(ev.value, relT);
        } else if (ev.type === 'exponentialRampToValueAtTime') {
          nativeParam.exponentialRampToValueAtTime(Math.max(1e-6, Math.abs(ev.value)) * (ev.value < 0 ? -1 : 1), relT);
        } else if (ev.type === 'setTargetAtTime') {
          nativeParam.setTargetAtTime(ev.value, relT, ev.timeConstant);
        } else if (ev.type === 'setValueCurveAtTime') {
          nativeParam.setValueCurveAtTime(new Float32Array(ev.values), relT, ev.duration);
        }
      } catch (paramErr) {
        logSandboxWarn('applyNativeParam:' + ev.type, paramErr);
      }
    }
  }

  function renderChunkPureJs(winStartSec, chunkFrames, sampleRate) {
    var outL = new Float32Array(chunkFrames);
    var outR = new Float32Array(chunkFrames);

    for (var c = 0; c < state.audioContexts.length; c++) {
      var ctxObj = state.audioContexts[c];
      var nodeById = {};
      for (var n = 0; n < ctxObj._nodes.length; n++) {
        nodeById[ctxObj._nodes[n]._id] = ctxObj._nodes[n];
      }
      var nextMap = {};
      for (var k = 0; k < ctxObj._connections.length; k++) {
        var conn = ctxObj._connections[k];
        if (!nextMap[conn.from]) nextMap[conn.from] = [];
        nextMap[conn.from].push(conn.to);
      }

      // Compute effective gain/pan chain from source to destination (cycles guarded)
      function collectChainsToDest(nodeId, chain, visited) {
        if (nodeId === 'dest') return [chain];
        if (visited[nodeId]) return [];
        visited[nodeId] = true;
        var nextIds = nextMap[nodeId] || [];
        var paths = [];
        for (var idx = 0; idx < nextIds.length; idx++) {
          var nid = nextIds[idx];
          var childNode = nodeById[nid];
          var nextChain = childNode ? chain.concat([childNode]) : chain.slice();
          var sub = collectChainsToDest(nid, nextChain, Object.assign({}, visited));
          for (var s = 0; s < sub.length; s++) paths.push(sub[s]);
        }
        return paths;
      }

      for (var sIdx = 0; sIdx < ctxObj._nodes.length; sIdx++) {
        var src = ctxObj._nodes[sIdx];
        if (src._kind !== 'oscillator' && src._kind !== 'bufferSource' && src._kind !== 'constantSource') continue;
        if (src._startTime === null) continue;
        var winEndSec = winStartSec + (chunkFrames / sampleRate);
        if (src._stopTime <= winStartSec || src._startTime >= winEndSec) continue;

        var chains = collectChainsToDest(src._id, [], {});
        if (chains.length === 0) continue;

        var startF = Math.max(0, Math.floor((src._startTime - winStartSec) * sampleRate));
        var endF = (src._stopTime < Infinity)
          ? Math.min(chunkFrames, Math.ceil((src._stopTime - winStartSec) * sampleRate))
          : chunkFrames;
        var phase = 0;

        for (var f = startF; f < endF; f++) {
          var tSec = winStartSec + (f / sampleRate);
          var sample = 0;
          if (src._kind === 'oscillator') {
            var freq = evaluateParamAt(src.frequency, tSec);
            var det = evaluateParamAt(src.detune, tSec);
            var effFreq = freq * Math.pow(2, det / 1200);
            phase += effFreq / sampleRate;
            phase = phase - Math.floor(phase);
            if (src.type === 'square') sample = phase < 0.5 ? 1 : -1;
            else if (src.type === 'sawtooth') sample = 2 * phase - 1;
            else if (src.type === 'triangle') sample = 1 - 4 * Math.abs(phase - 0.5);
            else sample = Math.sin(2 * Math.PI * phase);
          } else if (src._kind === 'constantSource') {
            sample = evaluateParamAt(src.offset, tSec);
          } else if (src._kind === 'bufferSource' && src.buffer && src.buffer.length > 0) {
            var rate = Math.max(0.01, evaluateParamAt(src.playbackRate, tSec));
            var bufSr = src.buffer.sampleRate || sampleRate;
            var elapsedSrcSec = (tSec - src._startTime) * rate + (src._offset || 0);
            var srcSamplePos = elapsedSrcSec * bufSr;
            if (src.loop) {
              srcSamplePos = ((srcSamplePos % src.buffer.length) + src.buffer.length) % src.buffer.length;
            }
            var bi = Math.floor(srcSamplePos);
            if (bi >= 0 && bi < src.buffer.length) {
              sample = src.buffer.getChannelData(0)[bi] || 0;
            }
          }

          for (var chIdx = 0; chIdx < chains.length; chIdx++) {
            var chainNodes = chains[chIdx];
            var g = 1.0;
            var pan = 0.0;
            for (var cn = 0; cn < chainNodes.length; cn++) {
              var cNode = chainNodes[cn];
              if (cNode._kind === 'gain') g *= evaluateParamAt(cNode.gain, tSec);
              else if (cNode._kind === 'stereoPanner') pan = Math.max(-1, Math.min(1, evaluateParamAt(cNode.pan, tSec)));
            }
            var panAngle = (pan + 1) * Math.PI * 0.25;
            outL[f] += sample * g * Math.cos(panAngle);
            outR[f] += sample * g * Math.sin(panAngle);
          }
        }
      }
    }
    return [outL, outR];
  }

  function renderChunkNativeOffline(winStartSec, chunkFrames, sampleRate) {
    var chunkDurSec = chunkFrames / sampleRate;
    var winEndSec = winStartSec + chunkDurSec;
    var activeSpecs = [];

    for (var c = 0; c < state.audioContexts.length; c++) {
      var ctxObj = state.audioContexts[c];
      var nodeMap = {};
      for (var n = 0; n < ctxObj._nodes.length; n++) {
        nodeMap[ctxObj._nodes[n]._id] = ctxObj._nodes[n];
      }
      var hasActiveSrc = false;
      for (var s = 0; s < ctxObj._nodes.length; s++) {
        var nd = ctxObj._nodes[s];
        if ((nd._kind === 'oscillator' || nd._kind === 'bufferSource' || nd._kind === 'constantSource') &&
            nd._startTime !== null &&
            nd._stopTime > winStartSec &&
            nd._startTime < winEndSec) {
          hasActiveSrc = true;
          break;
        }
      }
      if (hasActiveSrc) {
        activeSpecs.push({ ctx: ctxObj, nodeMap: nodeMap });
      }
    }

    if (activeSpecs.length === 0) {
      return Promise.resolve([new Float32Array(chunkFrames), new Float32Array(chunkFrames)]);
    }

    var offline = new NativeOfflineAudioContext(2, chunkFrames, sampleRate);
    for (var sp = 0; sp < activeSpecs.length; sp++) {
      var spec = activeSpecs[sp];
      var cObj = spec.ctx;
      var nativeNodes = { dest: offline.destination };

      for (var ni = 0; ni < cObj._nodes.length; ni++) {
        var vn = cObj._nodes[ni];
        if ((vn._kind === 'oscillator' || vn._kind === 'bufferSource' || vn._kind === 'constantSource') &&
            (vn._startTime === null || vn._stopTime <= winStartSec || vn._startTime >= winEndSec)) {
          continue;
        }
        if (vn._kind === 'gain') {
          var gn = offline.createGain();
          applyParamScheduleToNative(gn.gain, vn.gain, winStartSec, chunkDurSec);
          nativeNodes[vn._id] = gn;
        } else if (vn._kind === 'biquadFilter') {
          var bf = offline.createBiquadFilter();
          bf.type = vn.type;
          applyParamScheduleToNative(bf.frequency, vn.frequency, winStartSec, chunkDurSec);
          applyParamScheduleToNative(bf.detune, vn.detune, winStartSec, chunkDurSec);
          applyParamScheduleToNative(bf.Q, vn.Q, winStartSec, chunkDurSec);
          applyParamScheduleToNative(bf.gain, vn.gain, winStartSec, chunkDurSec);
          nativeNodes[vn._id] = bf;
        } else if (vn._kind === 'stereoPanner') {
          var stp = offline.createStereoPanner();
          applyParamScheduleToNative(stp.pan, vn.pan, winStartSec, chunkDurSec);
          nativeNodes[vn._id] = stp;
        } else if (vn._kind === 'compressor') {
          var cmp = offline.createDynamicsCompressor();
          applyParamScheduleToNative(cmp.threshold, vn.threshold, winStartSec, chunkDurSec);
          applyParamScheduleToNative(cmp.knee, vn.knee, winStartSec, chunkDurSec);
          applyParamScheduleToNative(cmp.ratio, vn.ratio, winStartSec, chunkDurSec);
          applyParamScheduleToNative(cmp.attack, vn.attack, winStartSec, chunkDurSec);
          applyParamScheduleToNative(cmp.release, vn.release, winStartSec, chunkDurSec);
          nativeNodes[vn._id] = cmp;
        } else if (vn._kind === 'delay') {
          var dly = offline.createDelay(vn._maxDelayTime);
          applyParamScheduleToNative(dly.delayTime, vn.delayTime, winStartSec, chunkDurSec);
          nativeNodes[vn._id] = dly;
        } else if (vn._kind === 'waveShaper') {
          var ws = offline.createWaveShaper();
          if (vn.curve) ws.curve = vn.curve;
          ws.oversample = vn.oversample || 'none';
          nativeNodes[vn._id] = ws;
        } else if (vn._kind === 'analyser' || vn._kind === 'passthrough') {
          nativeNodes[vn._id] = offline.createGain();
        } else if (vn._kind === 'oscillator') {
          var osc = offline.createOscillator();
          if (vn._periodicWave && typeof offline.createPeriodicWave === 'function' && vn._periodicWave._real) {
            osc.setPeriodicWave(offline.createPeriodicWave(vn._periodicWave._real, vn._periodicWave._imag));
          } else {
            osc.type = vn.type || 'sine';
          }
          applyParamScheduleToNative(osc.frequency, vn.frequency, winStartSec, chunkDurSec);
          applyParamScheduleToNative(osc.detune, vn.detune, winStartSec, chunkDurSec);
          var oStart = Math.max(0, vn._startTime - winStartSec);
          osc.start(oStart);
          if (vn._stopTime < Infinity) {
            osc.stop(Math.max(oStart + 0.0001, Math.min(chunkDurSec + 0.02, vn._stopTime - winStartSec)));
          }
          nativeNodes[vn._id] = osc;
        } else if (vn._kind === 'constantSource' && typeof offline.createConstantSource === 'function') {
          var cs = offline.createConstantSource();
          applyParamScheduleToNative(cs.offset, vn.offset, winStartSec, chunkDurSec);
          var cStart = Math.max(0, vn._startTime - winStartSec);
          cs.start(cStart);
          if (vn._stopTime < Infinity) {
            cs.stop(Math.max(cStart + 0.0001, Math.min(chunkDurSec + 0.02, vn._stopTime - winStartSec)));
          }
          nativeNodes[vn._id] = cs;
        } else if (vn._kind === 'bufferSource' && vn.buffer) {
          var bs = offline.createBufferSource();
          var nativeBuf = offline.createBuffer(
            vn.buffer.numberOfChannels,
            vn.buffer.length,
            vn.buffer.sampleRate
          );
          for (var ch = 0; ch < vn.buffer.numberOfChannels; ch++) {
            nativeBuf.copyToChannel(vn.buffer.getChannelData(ch), ch, 0);
          }
          bs.buffer = nativeBuf;
          bs.loop = Boolean(vn.loop);
          bs.loopStart = Number(vn.loopStart) || 0;
          bs.loopEnd = Number(vn.loopEnd) || 0;
          applyParamScheduleToNative(bs.playbackRate, vn.playbackRate, winStartSec, chunkDurSec);
          if (bs.detune) applyParamScheduleToNative(bs.detune, vn.detune, winStartSec, chunkDurSec);
          var bStart = Math.max(0, vn._startTime - winStartSec);
          var elapsedBeforeWin = Math.max(0, winStartSec - vn._startTime);
          var bOffset = (vn._offset || 0) + elapsedBeforeWin;
          bs.start(bStart, bOffset);
          if (vn._stopTime < Infinity) {
            bs.stop(Math.max(bStart + 0.0001, Math.min(chunkDurSec + 0.02, vn._stopTime - winStartSec)));
          }
          nativeNodes[vn._id] = bs;
        }
      }

      for (var ci = 0; ci < cObj._connections.length; ci++) {
        var edge = cObj._connections[ci];
        var fromN = nativeNodes[edge.from];
        var toN = nativeNodes[edge.to];
        if (fromN && toN) {
          try {
            fromN.connect(toN);
          } catch (connErr) {
            logSandboxWarn('connectNative', connErr);
          }
        }
      }
    }

    return offline.startRendering().then(function (rendered) {
      var l = rendered.getChannelData(0);
      var r = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : l;
      return [l, r];
    });
  }

  function uint8ToBase64(bytes) {
    var CHUNK = 8192;
    var parts = [];
    for (var i = 0; i < bytes.length; i += CHUNK) {
      var slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
      parts.push(String.fromCharCode.apply(null, slice));
    }
    if (typeof window.btoa === 'function') {
      return window.btoa(parts.join(''));
    }
    throw new Error('window.btoa is unavailable in WebView');
  }

  function countScheduledAudioEvents() {
    var count = 0;
    for (var i = 0; i < state.audioContexts.length; i++) {
      var nodes = state.audioContexts[i]._nodes;
      for (var j = 0; j < nodes.length; j++) {
        if ((nodes[j]._kind === 'oscillator' || nodes[j]._kind === 'bufferSource' || nodes[j]._kind === 'constantSource') &&
            nodes[j]._startTime !== null) {
          count++;
        }
      }
    }
    return count;
  }

  function exportCapturedAudio(durationSec, sampleRate) {
    var sr = Math.max(8000, Math.round(Number(sampleRate) || 48000));
    var dur = Math.max(0.5, Number(durationSec) || state.totalDurationSec || 10);
    var totalFrames = Math.max(1, Math.floor(dur * sr));
    var eventCount = countScheduledAudioEvents();

    if (eventCount === 0) {
      try {
        if (window.HyperDroidNative && typeof window.HyperDroidNative.onWebAudioCaptureComplete === 'function') {
          window.HyperDroidNative.onWebAudioCaptureComplete(true, 0, 0, 0, 0, '');
        }
      } catch (cbErr) {
        logSandboxWarn('audioCompleteEmpty', cbErr);
      }
      return Promise.resolve({
        hasAudio: false,
        totalFrames: 0,
        eventCount: 0,
        peakAmplitude: 0,
        post1sPeakAmplitude: 0
      });
    }

    var chunkMaxFrames = sr * 10; // 10s chunks = max ~3.8 MB transient buffer
    var frameCursor = 0;
    var overallPeak = 0;
    var post1sPeak = 0;

    function processNextChunk() {
      if (frameCursor >= totalFrames) {
        try {
          if (window.HyperDroidNative && typeof window.HyperDroidNative.onWebAudioCaptureComplete === 'function') {
            window.HyperDroidNative.onWebAudioCaptureComplete(true, totalFrames, eventCount, overallPeak, post1sPeak, '');
          }
        } catch (doneErr) {
          logSandboxWarn('audioComplete', doneErr);
        }
        return Promise.resolve({
          hasAudio: true,
          totalFrames: totalFrames,
          eventCount: eventCount,
          peakAmplitude: overallPeak,
          post1sPeakAmplitude: post1sPeak
        });
      }

      var curFrames = Math.min(chunkMaxFrames, totalFrames - frameCursor);
      var winStartSec = frameCursor / sr;
      var renderPromise = NativeOfflineAudioContext
        ? renderChunkNativeOffline(winStartSec, curFrames, sr)
        : Promise.resolve(renderChunkPureJs(winStartSec, curFrames, sr));

      return renderPromise.then(function (channels) {
        var outL = channels[0];
        var outR = channels[1];
        var pcmBytes = new Uint8Array(curFrames * 4);
        var dv = new DataView(pcmBytes.buffer);

        for (var i = 0; i < curFrames; i++) {
          var lf = Math.max(-1, Math.min(1, outL[i] || 0));
          var rf = Math.max(-1, Math.min(1, outR[i] || 0));
          var absMax = Math.max(Math.abs(lf), Math.abs(rf));
          if (absMax > overallPeak) overallPeak = absMax;
          if ((frameCursor + i) >= sr && absMax > post1sPeak) post1sPeak = absMax;

          var li = Math.max(-32768, Math.min(32767, Math.round(lf * 32767)));
          var ri = Math.max(-32768, Math.min(32767, Math.round(rf * 32767)));
          dv.setInt16(i * 4, li, true);
          dv.setInt16(i * 4 + 2, ri, true);
        }

        if (window.HyperDroidNative && typeof window.HyperDroidNative.onWebAudioPcmChunk === 'function') {
          var SLICE_BYTES = 196608; // 192 KB aligned on 3*4 bytes for fast Base64 streaming
          for (var off = 0; off < pcmBytes.length; off += SLICE_BYTES) {
            var slice = pcmBytes.subarray(off, Math.min(pcmBytes.length, off + SLICE_BYTES));
            window.HyperDroidNative.onWebAudioPcmChunk(uint8ToBase64(slice));
          }
        }

        frameCursor += curFrames;
        return processNextChunk();
      });
    }

    return processNextChunk().catch(function (err) {
      var errText = err && err.message ? String(err.message) : String(err || 'WebAudio export failure');
      try {
        if (window.HyperDroidNative && typeof window.HyperDroidNative.onWebAudioCaptureComplete === 'function') {
          window.HyperDroidNative.onWebAudioCaptureComplete(false, frameCursor, eventCount, overallPeak, post1sPeak, errText);
        }
      } catch (cbErr) {
        logSandboxWarn('audioErrorBridge', cbErr);
      }
      throw err;
    });
  }

  function renderCapturedAudioPcmForTest(durationSec, sampleRate) {
    var sr = Math.max(8000, Math.round(Number(sampleRate) || 48000));
    var dur = Math.max(0.5, Number(durationSec) || state.totalDurationSec || 10);
    var totalFrames = Math.max(1, Math.floor(dur * sr));
    var eventCount = countScheduledAudioEvents();
    var ch = renderChunkPureJs(0, totalFrames, sr);
    var pcm = new Int16Array(totalFrames * 2);
    var overallPeak = 0;
    var post1sPeak = 0;

    for (var i = 0; i < totalFrames; i++) {
      var lf = Math.max(-1, Math.min(1, ch[0][i] || 0));
      var rf = Math.max(-1, Math.min(1, ch[1][i] || 0));
      var absMax = Math.max(Math.abs(lf), Math.abs(rf));
      if (absMax > overallPeak) overallPeak = absMax;
      if (i >= sr && absMax > post1sPeak) post1sPeak = absMax;
      pcm[i * 2] = Math.max(-32768, Math.min(32767, Math.round(lf * 32767)));
      pcm[i * 2 + 1] = Math.max(-32768, Math.min(32767, Math.round(rf * 32767)));
    }

    return {
      hasAudio: eventCount > 0,
      sampleRate: sr,
      totalFrames: totalFrames,
      eventCount: eventCount,
      peakAmplitude: overallPeak,
      post1sPeakAmplitude: post1sPeak,
      pcm: pcm
    };
  }

  // 6. Timeline Collection & Duration Auto-Detection
  function collectTimelinesList() {
    var list = [];
    var raw = window.__timelines;
    if (Array.isArray(raw)) {
      for (var i = 0; i < raw.length; i++) if (raw[i]) list.push(raw[i]);
    } else if (raw && typeof raw === 'object') {
      for (var k in raw) {
        if (Object.prototype.hasOwnProperty.call(raw, k) && raw[k]) list.push(raw[k]);
      }
    }
    return list;
  }

  function detectDuration() {
    var maxSec = 0;
    var globalCandidates = [window.TOTAL_DURATION, window.totalDuration, window.DURATION_SEC];
    for (var g = 0; g < globalCandidates.length; g++) {
      var gv = Number(globalCandidates[g]);
      if (isFinite(gv) && gv > maxSec) maxSec = gv;
    }
    try {
      var rootEl = document.querySelector('[data-duration]');
      if (rootEl) {
        var rd = Number(rootEl.getAttribute('data-duration'));
        if (isFinite(rd) && rd > 0) maxSec = Math.max(maxSec, rd);
      }
    } catch (domErr) {
      logSandboxWarn('detectDurationDom', domErr);
    }
    try {
      if (window.gsap && window.gsap.globalTimeline) {
        var gd = window.gsap.globalTimeline.totalDuration();
        if (isFinite(gd) && gd > maxSec) maxSec = gd;
      }
    } catch (gsapErr) {
      logSandboxWarn('detectDurationGsap', gsapErr);
    }
    try {
      var tls = collectTimelinesList();
      for (var i = 0; i < tls.length; i++) {
        var tl = tls[i];
        if (tl && typeof tl.totalDuration === 'function') {
          var td = tl.totalDuration();
          if (isFinite(td) && td > maxSec) maxSec = td;
        }
      }
    } catch (tlErr) {
      logSandboxWarn('detectDurationTimelines', tlErr);
    }
    try {
      if (document.getAnimations) {
        var anims = document.getAnimations({ subtree: true });
        for (var j = 0; j < anims.length; j++) {
          var timing = anims[j].effect && anims[j].effect.getComputedTiming
            ? anims[j].effect.getComputedTiming()
            : null;
          if (timing && isFinite(timing.endTime) && timing.endTime > 0) {
            maxSec = Math.max(maxSec, timing.endTime / 1000);
          }
        }
      }
    } catch (animErr) {
      logSandboxWarn('detectDurationWapi', animErr);
    }
    state.detectedDurationSec = maxSec;
    return maxSec;
  }

  function syncClipWindowsAndMedia(tSec) {
    try {
      var clips = document.querySelectorAll('.clip[data-start], [data-start][data-duration]');
      for (var i = 0; i < clips.length; i++) {
        var el = clips[i];
        var start = Number(el.getAttribute('data-start')) || 0;
        var durAttr = el.getAttribute('data-duration');
        var dur = durAttr !== null ? Number(durAttr) : Infinity;
        if (!isFinite(dur) || dur <= 0) dur = Infinity;
        var active = tSec >= start - 1e-4 && tSec < start + dur - 1e-4;
        if (!el.hasAttribute('data-orig-vis')) {
          el.setAttribute('data-orig-vis', el.style.visibility || '');
        }
        el.style.visibility = active ? (el.getAttribute('data-orig-vis') || 'visible') : 'hidden';

        if (el.tagName === 'VIDEO' || el.tagName === 'AUDIO') {
          try {
            if (!el.paused) el.pause();
            if (active && isFinite(el.duration) && el.duration > 0) {
              var localTime = Math.max(0, (tSec - start) % el.duration);
              if (Math.abs(el.currentTime - localTime) > 0.03) {
                el.currentTime = localTime;
              }
            }
          } catch (mediaErr) {
            logSandboxWarn('syncMediaElement', mediaErr);
          }
        }
      }
    } catch (clipErr) {
      logSandboxWarn('syncClipWindows', clipErr);
    }
  }

  function invokeUserSeekHooks(tSec) {
    var dur = state.totalDurationSec > 0 ? state.totalDurationSec : (state.detectedDurationSec || 10);
    var progress01 = dur > 0 ? Math.max(0, Math.min(1, tSec / dur)) : 0;

    for (var i = 0; i < state.userSeekFns.length; i++) {
      try { state.userSeekFns[i](tSec); } catch (e) { reportError(e, 'userSeek'); }
    }
    if (typeof window.renderFrameAt === 'function') {
      try { window.renderFrameAt(tSec); } catch (e) { reportError(e, 'window.renderFrameAt'); }
    }
    if (typeof window.setCurrentTime === 'function') {
      try { window.setCurrentTime(tSec); } catch (e) { reportError(e, 'window.setCurrentTime'); }
    }
    if (typeof window.setProgress === 'function') {
      try { window.setProgress(progress01); } catch (e) { reportError(e, 'window.setProgress'); }
    }
    if (typeof window.seekTo === 'function' && window.seekTo !== seekTo) {
      try { window.seekTo(tSec); } catch (e) { reportError(e, 'window.seekTo'); }
    }
    if (typeof window.__seek === 'function') {
      try { window.__seek(tSec); } catch (e) { reportError(e, 'window.__seek'); }
    }

    var tls = collectTimelinesList();
    for (var j = 0; j < tls.length; j++) {
      var tl = tls[j];
      try {
        if (tl && typeof tl.pause === 'function') tl.pause();
        if (tl && typeof tl.time === 'function') tl.time(tSec, false);
        else if (tl && typeof tl.seek === 'function') tl.seek(tSec);
      } catch (e) { reportError(e, '__timelines'); }
    }
    for (var k = 0; k < state.userTimelines.length; k++) {
      var utl = state.userTimelines[k];
      try {
        if (utl && typeof utl.pause === 'function') utl.pause();
        if (utl && typeof utl.time === 'function') utl.time(tSec, false);
      } catch (e) { reportError(e, 'registeredTimeline'); }
    }

    try {
      if (tls.length === 0 && state.userTimelines.length === 0 && window.gsap && window.gsap.globalTimeline) {
        var gtl = window.gsap.globalTimeline;
        if (!gtl.paused()) gtl.pause();
        gtl.time(tSec, false);
      }
    } catch (e) {
      reportError(e, 'gsap.globalTimeline');
    }

    try {
      if (document.getAnimations) {
        var anims = document.getAnimations({ subtree: true });
        for (var a = 0; a < anims.length; a++) {
          var anim = anims[a];
          if (anim.playState === 'running') anim.pause();
          anim.currentTime = tSec * 1000;
        }
      }
    } catch (wapiErr) {
      logSandboxWarn('webAnimations', wapiErr);
    }

    try {
      if (window.anime && Array.isArray(window.anime.running)) {
        for (var m = 0; m < window.anime.running.length; m++) {
          var inst = window.anime.running[m];
          if (inst && typeof inst.pause === 'function') inst.pause();
          if (inst && typeof inst.seek === 'function') inst.seek(tSec * 1000);
        }
      }
    } catch (animeErr) {
      logSandboxWarn('animeJs', animeErr);
    }
  }

  function seekTo(timeSec, isPrimaryFrame) {
    state.deterministic = true;
    state.audioRecordingMuted = (isPrimaryFrame === false);

    var tSec = Math.max(0, Number(timeSec) || 0);
    var targetMs = tSec * 1000;
    var prevMs = state.virtualTimeMs;

    flushVirtualTimersChronological(targetMs);
    syncClipWindowsAndMedia(tSec);
    invokeUserSeekHooks(tSec);

    var deltaMs = targetMs - prevMs;
    if (deltaMs > 0 && deltaMs <= 120) {
      var stepMs = 1000 / Math.max(1, state.fps);
      var cursor = prevMs + stepMs;
      var guard = 0;
      while (cursor <= targetMs + 0.001 && guard < 8) {
        state.virtualTimeMs = Math.min(cursor, targetMs);
        flushVirtualRAFs(state.virtualTimeMs);
        cursor += stepMs;
        guard++;
      }
      state.virtualTimeMs = targetMs;
    } else {
      state.virtualTimeMs = targetMs;
      flushVirtualRAFs(targetMs);
    }
    flushVirtualTimersChronological(targetMs);
    state.lastRafTimeMs = targetMs;
    state.audioRecordingMuted = false;

    if (state.selectedElementId) {
      sendSelectionInfo(state.selectedElementId);
    }
  }

  function applyVarsPatch(vars) {
    if (!vars || typeof vars !== 'object') return;
    window.__HYPER_VARS__ = Object.assign({}, window.__HYPER_VARS__ || {}, vars);
    for (var key in vars) {
      if (!Object.prototype.hasOwnProperty.call(vars, key)) continue;
      var val = vars[key];
      document.documentElement.style.setProperty('--' + key, String(val));
      var textEls = document.querySelectorAll('[data-var-text="' + key + '"]');
      for (var i = 0; i < textEls.length; i++) {
        textEls[i].textContent = String(val);
      }
      var srcEls = document.querySelectorAll('[data-var-src="' + key + '"]');
      for (var j = 0; j < srcEls.length; j++) {
        srcEls[j].setAttribute('src', String(val));
      }
    }
  }

  function applyGradePreview(grade) {
    if (!grade || !document.body) return;
    var bright = Math.max(0.2, 1 + (Number(grade.exposure) || 0) * 0.5);
    var contrast = Math.max(0.5, Number(grade.contrast) || 1);
    var sat = Math.max(0, Number(grade.saturation) || 1);
    var temp = Number(grade.temperature) || 0;
    var sepia = temp > 0 ? temp * 0.45 : 0;
    var hue = temp < 0 ? temp * 35 : 0;
    document.documentElement.style.filter =
      'brightness(' + bright.toFixed(3) + ') contrast(' + contrast.toFixed(3) +
      ') saturate(' + sat.toFixed(3) + ') sepia(' + sepia.toFixed(3) +
      ') hue-rotate(' + hue.toFixed(1) + 'deg)';

    var vig = Math.max(0, Math.min(0.8, Number(grade.vignette) || 0));
    if (vig > 0.01) {
      if (!state.vignetteEl) {
        var vEl = document.createElement('div');
        vEl.setAttribute('data-hyperdroid-vignette', '1');
        vEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483640;';
        document.body.appendChild(vEl);
        state.vignetteEl = vEl;
      }
      state.vignetteEl.style.background =
        'radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 45%, rgba(0,0,0,' + vig.toFixed(3) + ') 100%)';
    } else if (state.vignetteEl) {
      state.vignetteEl.style.background = 'none';
    }
  }

  function parseTranslatePair(val) {
    if (!val || val === 'none') return [0, 0];
    var parts = String(val).trim().split(/\s+/);
    var tx = parseFloat(parts[0]) || 0;
    var ty = parseFloat(parts[1] || '0') || 0;
    return [tx, ty];
  }

  function rgbToHex(rgbStr) {
    if (!rgbStr) return '#F4F3F0';
    if (rgbStr.charAt(0) === '#') return rgbStr;
    var m = rgbStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (!m) return '#F4F3F0';
    var toHex = function (n) { return Number(n).toString(16).padStart(2, '0'); };
    return '#' + toHex(m[1]) + toHex(m[2]) + toHex(m[3]);
  }

  function sendSelectionInfo(elementId) {
    var el = elementId ? document.getElementById(elementId) : null;
    if (!el || !window.parent || window.parent === window) {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'HYPER_SELECTION', payload: null }, '*');
      }
      return;
    }
    var r = el.getBoundingClientRect();
    var vw = Math.max(1, window.innerWidth);
    var vh = Math.max(1, window.innerHeight);
    var cs = window.getComputedStyle(el);
    var tr = parseTranslatePair(el.style.translate || cs.translate);
    var sc = parseFloat(el.style.scale || cs.scale || '1');
    if (!isFinite(sc)) sc = 1;
    var rot = parseFloat(el.style.rotate || cs.rotate || '0');
    if (!isFinite(rot)) rot = 0;

    var hasElementChildren = false;
    for (var i = 0; i < el.childNodes.length; i++) {
      if (el.childNodes[i].nodeType === 1) { hasElementChildren = true; break; }
    }

    window.parent.postMessage({
      type: 'HYPER_SELECTION',
      payload: {
        id: el.id,
        tagName: el.tagName.toLowerCase(),
        textContent: hasElementChildren ? '' : (el.textContent || ''),
        color: rgbToHex(cs.color),
        backgroundColor: rgbToHex(cs.backgroundColor),
        fontSize: cs.fontSize,
        opacity: parseFloat(cs.opacity || '1') || 1,
        tx: tr[0],
        ty: tr[1],
        scale: sc,
        rotateDeg: rot,
        isClip: el.classList.contains('clip') || el.hasAttribute('data-start'),
        rect: {
          x: Math.max(0, r.left / vw),
          y: Math.max(0, r.top / vh),
          w: Math.max(0, r.width / vw),
          h: Math.max(0, r.height / vh)
        }
      }
    }, '*');
  }

  function hitTestNormalized(nx, ny) {
    var px = Math.max(0, Math.min(window.innerWidth - 1, nx * window.innerWidth));
    var py = Math.max(0, Math.min(window.innerHeight - 1, ny * window.innerHeight));
    var target = document.elementFromPoint(px, py);
    while (target && target !== document.body && target !== document.documentElement) {
      if (target.id && !target.hasAttribute('data-hyperdroid-vignette')) {
        state.selectedElementId = target.id;
        sendSelectionInfo(target.id);
        return;
      }
      target = target.parentElement;
    }
    state.selectedElementId = null;
    sendSelectionInfo(null);
  }

  function patchElementLive(elementId, patch) {
    var el = document.getElementById(elementId);
    if (!el || !patch) return;
    if (typeof patch.textContent === 'string') {
      var hasElChild = false;
      for (var i = 0; i < el.childNodes.length; i++) {
        if (el.childNodes[i].nodeType === 1) { hasElChild = true; break; }
      }
      if (!hasElChild) el.textContent = patch.textContent;
    }
    if (patch.color !== undefined) el.style.color = patch.color;
    if (patch.backgroundColor !== undefined) el.style.backgroundColor = patch.backgroundColor;
    if (patch.opacity !== undefined) el.style.opacity = String(patch.opacity);
    if (patch.tx !== undefined || patch.ty !== undefined) {
      el.style.translate = Math.round(patch.tx || 0) + 'px ' + Math.round(patch.ty || 0) + 'px';
    }
    if (patch.scale !== undefined) el.style.scale = String(patch.scale);
    if (patch.rotateDeg !== undefined) el.style.rotate = Math.round(patch.rotateDeg) + 'deg';
    sendSelectionInfo(elementId);
  }

  function waitCompositorCommit(frameIdx, done) {
    if (frameIdx === 0) {
      nativeRAF(function () { nativeRAF(function () { done(); }); });
    } else {
      nativeRAF(function () { done(); });
    }
  }

  function waitMediaAndFonts() {
    var tasks = [];
    if (document.fonts && document.fonts.ready) {
      tasks.push(document.fonts.ready.catch(function (err) { logSandboxWarn('fontsReady', err); }));
    }
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (!img.complete && typeof img.decode === 'function') {
        tasks.push(img.decode().catch(function (err) { logSandboxWarn('imgDecode', err); }));
      }
    }
    if (tasks.length === 0) return Promise.resolve();
    return Promise.race([
      Promise.all(tasks),
      new Promise(function (resolve) { nativeSetTimeout(resolve, 180); })
    ]);
  }

  function flushWebGL(forceSync) {
    for (var i = 0; i < state.glContexts.length; i++) {
      var gl = state.glContexts[i];
      try {
        if (forceSync && typeof gl.finish === 'function') {
          gl.finish();
        } else if (typeof gl.flush === 'function') {
          gl.flush();
        } else if (typeof gl.finish === 'function') {
          gl.finish();
        }
      } catch (glErr) {
        logSandboxWarn('webglFlush', glErr);
      }
    }
  }

  function renderFrame(frameIdx, timeSec, frameId, isPrimaryFrame) {
    if (!state.pageLoaded) {
      window.addEventListener('load', function onLateLoad() {
        state.pageLoaded = true;
        renderFrame(frameIdx, timeSec, frameId, isPrimaryFrame);
      }, { once: true });
      return;
    }
    try {
      seekTo(timeSec, isPrimaryFrame !== false);
      var prepPromise = (frameIdx === 0) ? waitMediaAndFonts() : Promise.resolve();
      prepPromise.then(function () {
        flushWebGL(frameIdx === 0);
        waitCompositorCommit(frameIdx, function () {
          var errMsg = state.lastError ? state.lastError.message : '';
          try {
            if (window.HyperDroidNative && typeof window.HyperDroidNative.onFrameReady === 'function') {
              window.HyperDroidNative.onFrameReady(Number(frameId), errMsg);
            }
          } catch (nativeErr) {
            logSandboxWarn('onFrameReady', nativeErr);
          }
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage({
                type: 'HYPER_FRAME_READY',
                frameIdx: frameIdx,
                timeSec: timeSec,
                frameId: frameId
              }, '*');
            }
          } catch (postErr) {
            logSandboxWarn('parentFrameReady', postErr);
          }
        });
      });
    } catch (err) {
      reportError(err, 'renderFrame');
      try {
        if (window.HyperDroidNative && typeof window.HyperDroidNative.onFrameReady === 'function') {
          window.HyperDroidNative.onFrameReady(Number(frameId), String(err));
        }
      } catch (nativeErr) {
        logSandboxWarn('onFrameReadyError', nativeErr);
      }
    }
  }

  function setSeed(newSeed) {
    state.seed = (Number(newSeed) || 0x1337BEEF) >>> 0;
    prngState = state.seed;
  }

  function setFps(fps) {
    var parsed = Number(fps);
    if (isFinite(parsed) && parsed > 0) state.fps = parsed;
  }

  function setDuration(durSec) {
    var parsed = Number(durSec);
    if (isFinite(parsed) && parsed >= 0.5) state.totalDurationSec = parsed;
  }

  window.__HYPERDROID__ = {
    __initialized: true,
    setSeed: setSeed,
    setFps: setFps,
    setDuration: setDuration,
    seekTo: seekTo,
    renderFrame: renderFrame,
    detectDuration: detectDuration,
    exportCapturedAudio: exportCapturedAudio,
    renderCapturedAudioPcmForTest: renderCapturedAudioPcmForTest,
    getCapturedAudioSummary: function () {
      return {
        contexts: state.audioContexts.length,
        eventCount: countScheduledAudioEvents()
      };
    },
    onSeek: function (fn) {
      if (typeof fn === 'function') state.userSeekFns.push(fn);
    },
    registerTimeline: function (tl) {
      if (tl) state.userTimelines.push(tl);
    },
    getState: function () {
      return {
        deterministic: state.deterministic,
        virtualTimeMs: state.virtualTimeMs,
        detectedDurationSec: detectDuration(),
        totalDurationSec: state.totalDurationSec,
        audioEvents: countScheduledAudioEvents(),
        lastError: state.lastError
      };
    }
  };

  window.addEventListener('message', function (ev) {
    var data = ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'HYPER_SEEK') {
      if (!state.pageLoaded) {
        state.pendingSeek = {
          timeSec: data.timeSec,
          fps: data.fps,
          seed: data.seed,
          resetSeed: Boolean(data.resetSeed)
        };
        return;
      }
      state.initialSeekDone = true;
      if (typeof data.fps === 'number') setFps(data.fps);
      if (typeof data.seed === 'number' && data.resetSeed) setSeed(data.seed);
      seekTo(data.timeSec, true);
      flushWebGL(false);
      nativeRAF(function () {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({
            type: 'HYPER_SEEK_ACK',
            timeSec: data.timeSec,
            detectedDurationSec: detectDuration()
          }, '*');
        }
      });
    } else if (data.type === 'HYPER_PATCH_VARS') {
      applyVarsPatch(data.vars);
      seekTo(state.virtualTimeMs / 1000, true);
    } else if (data.type === 'HYPER_SET_GRADE') {
      applyGradePreview(data.grade);
    } else if (data.type === 'HYPER_HIT_TEST') {
      hitTestNormalized(Number(data.nx) || 0, Number(data.ny) || 0);
    } else if (data.type === 'HYPER_SELECT_ID') {
      state.selectedElementId = data.elementId || null;
      sendSelectionInfo(state.selectedElementId);
    } else if (data.type === 'HYPER_PATCH_ELEMENT') {
      patchElementLive(data.elementId, data.patch);
    } else if (data.type === 'HYPER_DETECT_DURATION') {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'HYPER_DURATION',
          detectedDurationSec: detectDuration()
        }, '*');
      }
    }
  });

  window.addEventListener('load', function () {
    state.pageLoaded = true;
    var queuedSeek = state.pendingSeek;
    state.pendingSeek = null;
    if (queuedSeek) {
      state.initialSeekDone = true;
      if (typeof queuedSeek.fps === 'number') setFps(queuedSeek.fps);
      if (typeof queuedSeek.seed === 'number' && queuedSeek.resetSeed) setSeed(queuedSeek.seed);
      seekTo(queuedSeek.timeSec, true);
      flushWebGL(true);
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'HYPER_SEEK_ACK',
          timeSec: queuedSeek.timeSec,
          detectedDurationSec: detectDuration()
        }, '*');
      }
    } else if (!isNativeRender && !state.initialSeekDone) {
      state.initialSeekDone = true;
      seekTo(0, true);
      flushWebGL(true);
    }
    nativeSetTimeout(function () {
      var dur = detectDuration();
      try {
        if (window.HyperDroidNative && typeof window.HyperDroidNative.onDurationDetected === 'function') {
          window.HyperDroidNative.onDurationDetected(dur);
        }
      } catch (nativeErr) {
        logSandboxWarn('onDurationDetected', nativeErr);
      }
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'HYPER_READY', detectedDurationSec: dur }, '*');
        }
      } catch (postErr) {
        logSandboxWarn('parentReady', postErr);
      }
    }, 60);
  });
})();`;