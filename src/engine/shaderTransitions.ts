export interface ShaderTransitionMeta {
  id: string;
  name: string;
  description: string;
  defaultAccent: string;
}

export const SHADER_TRANSITION_CATALOG: ShaderTransitionMeta[] = [
  {
    id: 'domain-warp',
    name: 'Domain Warp',
    description: 'Organic multi-octave FBM noise warp with luminous edge seam.',
    defaultAccent: '#2BD496'
  },
  {
    id: 'ridged-burn',
    name: 'Ridged Burn',
    description: 'High-contrast ridged noise dissolve with heated ember edge.',
    defaultAccent: '#F0B429'
  },
  {
    id: 'whip-pan',
    name: 'Whip Pan',
    description: 'Directional 10-tap horizontal motion-blurred camera whip.',
    defaultAccent: '#4BA3D2'
  },
  {
    id: 'sdf-iris',
    name: 'SDF Iris Pulse',
    description: 'Aspect-corrected radial SDF reveal with harmonic ripple rings.',
    defaultAccent: '#2BD496'
  },
  {
    id: 'ripple-waves',
    name: 'Ripple Waves',
    description: 'Concentric shockwave distortion from frame center.',
    defaultAccent: '#4BA3D2'
  },
  {
    id: 'gravitational-lens',
    name: 'Gravitational Lens',
    description: 'Chromatic radial bend and event-horizon compression.',
    defaultAccent: '#F25C54'
  },
  {
    id: 'cinematic-zoom',
    name: 'Cinematic Zoom',
    description: '12-tap radial optical zoom with subtle RGB channel split.',
    defaultAccent: '#F4F3F0'
  },
  {
    id: 'cross-dissolve',
    name: 'Soft Cross Dissolve',
    description: 'Smooth gamma-balanced optical crossfade.',
    defaultAccent: '#D4D2CC'
  }
];

/**
 * Offline WebGL shader transition runtime bundled as public/vendor/hyper-shaders.js
 * and android/app/src/main/assets/vendor/hyper-shaders.js.
 */
export const HYPER_SHADERS_SCRIPT = String.raw`(function () {
  if (window.HyperShaders) return;

  var COMMON_HDR = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform float u_progress;',
    'uniform vec2 u_resolution;',
    'uniform vec3 u_from_color;',
    'uniform vec3 u_to_color;',
    'uniform vec3 u_accent;',
    'float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y); }',
    'float fbm(vec2 p){ float v=0.0, a=0.5; for(int i=0;i<4;i++){ v+=a*vnoise(p); p*=2.03; a*=0.5; } return v; }',
    'vec3 scenePattern(vec2 uv, vec3 base, float phase){ float grid = step(0.96, fract(uv.x * 8.0)) + step(0.96, fract(uv.y * 12.0)); float grad = 0.65 + 0.35 * sin(uv.y * 3.14159 + phase); return base * grad + u_accent * grid * 0.14; }'
  ].join('\n');

  var FRAGS = {
    'domain-warp': COMMON_HDR + '\nvoid main(){ vec2 q=vec2(fbm(v_uv*3.0), fbm(v_uv*3.0+vec2(5.2,1.3))); float n=fbm(v_uv*3.0+q*2.5); vec2 wd=(q-0.5)*0.32; vec3 A=scenePattern(clamp(v_uv+wd*u_progress,0.0,1.0),u_from_color,0.0); vec3 B=scenePattern(clamp(v_uv-wd*(1.0-u_progress),0.0,1.0),u_to_color,1.6); float e=smoothstep(u_progress-0.08,u_progress+0.08,n); float em=smoothstep(0.09,0.0,abs(n-u_progress))*(1.0-step(1.0,u_progress)); gl_FragColor=vec4(mix(B,A,e)+u_accent*em*1.4,1.0); }',
    'ridged-burn': COMMON_HDR + '\nvoid main(){ float n=abs(fbm(v_uv*4.5)*2.0-1.0); vec3 A=scenePattern(v_uv,u_from_color,0.0); vec3 B=scenePattern(v_uv,u_to_color,1.4); float e=smoothstep(u_progress-0.05,u_progress+0.05,n); float heat=smoothstep(0.11,0.0,abs(n-u_progress))*(1.0-step(1.0,u_progress)); gl_FragColor=vec4(mix(B,A,e)+u_accent*heat*2.2,1.0); }',
    'whip-pan': COMMON_HDR + '\nvoid main(){ vec3 fromC=vec3(0.0); vec3 toC=vec3(0.0); float fo=u_progress*1.2; float to=(1.0-u_progress)*1.2; for(int i=0;i<8;i++){ float f=float(i)/8.0; fromC+=scenePattern(clamp(vec2(v_uv.x+fo+u_progress*0.07*f,v_uv.y),0.0,1.0),u_from_color,0.0); toC+=scenePattern(clamp(vec2(v_uv.x-to-(1.0-u_progress)*0.07*f,v_uv.y),0.0,1.0),u_to_color,1.5); } gl_FragColor=vec4(mix(fromC/8.0,toC/8.0,u_progress),1.0); }',
    'sdf-iris': COMMON_HDR + '\nvoid main(){ vec2 uv=(v_uv-0.5)*vec2(u_resolution.x/max(1.0,u_resolution.y),1.0); float d=length(uv); float rad=u_progress*1.15; float edge=smoothstep(rad+0.005,rad-0.005,d); float ring=exp(-abs(d-rad)*24.0)*u_progress*(1.0-u_progress)*4.0; vec3 A=scenePattern(v_uv,u_from_color,0.0); vec3 B=scenePattern(v_uv,u_to_color,1.2); gl_FragColor=vec4(mix(A,B,edge)+u_accent*ring*0.8,1.0); }',
    'ripple-waves': COMMON_HDR + '\nvoid main(){ vec2 uv=v_uv-0.5; float dist=length(uv); vec2 dir=normalize(uv+0.001); float w=exp(sin(dist*24.0-u_progress*12.0)-1.0); vec3 A=scenePattern(clamp(v_uv+dir*w*u_progress*0.05,0.0,1.0),u_from_color,0.0); vec3 B=scenePattern(clamp(v_uv-dir*w*(1.0-u_progress)*0.05,0.0,1.0),u_to_color,1.5); gl_FragColor=vec4(mix(A+u_accent*w*u_progress*0.2,B,u_progress),1.0); }',
    'gravitational-lens': COMMON_HDR + '\nvoid main(){ vec2 uv=v_uv-0.5; float dist=length(uv); float pull=u_progress*1.8; float warp=pull*0.24/(dist+0.12); vec3 A=scenePattern(clamp(v_uv-uv*warp,0.0,1.0),u_from_color,0.0); vec3 B=scenePattern(v_uv,u_to_color,1.8); float horizon=smoothstep(0.0,0.3,dist/(1.0-u_progress*0.8+0.001)); vec3 lensed=A*mix(1.0,horizon,smoothstep(0.0,0.35,u_progress)); gl_FragColor=vec4(mix(lensed,B,smoothstep(0.3,0.92,u_progress)),1.0); }',
    'cinematic-zoom': COMMON_HDR + '\nvoid main(){ vec2 d=v_uv-vec2(0.5); vec3 A=vec3(0.0); vec3 B=vec3(0.0); for(int i=0;i<8;i++){ float f=float(i)/8.0; A+=scenePattern(clamp(v_uv-d*u_progress*0.1*f,0.0,1.0),u_from_color,0.0); B+=scenePattern(clamp(v_uv+d*(1.0-u_progress)*0.08*f,0.0,1.0),u_to_color,1.6); } gl_FragColor=vec4(mix(A/8.0,B/8.0,smoothstep(0.25,0.85,u_progress)),1.0); }',
    'cross-dissolve': COMMON_HDR + '\nvoid main(){ vec3 A=scenePattern(v_uv,u_from_color,0.0); vec3 B=scenePattern(v_uv,u_to_color,1.5); gl_FragColor=vec4(mix(A,B,smoothstep(0.0,1.0,u_progress)),1.0); }'
  };

  function hexToRgb(hex) {
    var clean = String(hex || '#1a1918').replace('#', '');
    if (clean.length === 3) clean = clean[0]+clean[0]+clean[1]+clean[1]+clean[2]+clean[2];
    var n = parseInt(clean, 16);
    if (isNaN(n)) return [0.1, 0.1, 0.1];
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function createRunner(canvas, shaderName, opts) {
    var gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: false });
    if (!gl) return { render: function () {} };
    var vsSrc = 'attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }';
    var fsSrc = FRAGS[shaderName] || FRAGS['domain-warp'];

    function compile(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        var info = gl.getShaderInfoLog(s) || 'unknown shader error';
        gl.deleteShader(s);
        console.error('[HyperShaders] Shader compile failed:', info);
        return null;
      }
      return s;
    }
    var vs = compile(gl.VERTEX_SHADER, vsSrc);
    var fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return { render: function () {} };
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('[HyperShaders] Program link failed:', gl.getProgramInfoLog(prog) || 'unknown link error');
      gl.deleteProgram(prog);
      return { render: function () {} };
    }
    gl.useProgram(prog);

    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    var uProg = gl.getUniformLocation(prog, 'u_progress');
    var uRes = gl.getUniformLocation(prog, 'u_resolution');
    var uFrom = gl.getUniformLocation(prog, 'u_from_color');
    var uTo = gl.getUniformLocation(prog, 'u_to_color');
    var uAccent = gl.getUniformLocation(prog, 'u_accent');

    var fromRgb = hexToRgb((opts && opts.fromColor) || '#1A1918');
    var toRgb = hexToRgb((opts && opts.toColor) || '#12382B');
    var accRgb = hexToRgb((opts && opts.accentColor) || '#2BD496');

    return {
      render: function (progress) {
        if (canvas.width !== canvas.clientWidth && canvas.clientWidth > 0) canvas.width = canvas.clientWidth;
        if (canvas.height !== canvas.clientHeight && canvas.clientHeight > 0) canvas.height = canvas.clientHeight;
        gl.viewport(0, 0, canvas.width || 640, canvas.height || 360);
        gl.useProgram(prog);
        gl.uniform1f(uProg, Math.max(0, Math.min(1, Number(progress) || 0)));
        gl.uniform2f(uRes, canvas.width || 640, canvas.height || 360);
        gl.uniform3fv(uFrom, fromRgb);
        gl.uniform3fv(uTo, toRgb);
        gl.uniform3fv(uAccent, accRgb);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    };
  }

  window.HyperShaders = {
    list: Object.keys(FRAGS),
    createRunner: createRunner
  };
})();`;
