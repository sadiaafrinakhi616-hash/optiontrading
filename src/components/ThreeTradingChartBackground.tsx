import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { shouldSkipHeavyWebGl } from '../shared/browserCompat';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function detectSoftwareWebGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface CandleSeed {
  x: number;
  z: number;
  baseOpen: number;
  baseClose: number;
  phase: number;
  amp: number;
  bullish: boolean;
}

export const ThreeTradingChartBackground: React.FC = () => {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    if (shouldSkipHeavyWebGl()) return;

    const isSoftwareGl = detectSoftwareWebGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    let scene: THREE.Scene;
    let envTexture: THREE.Texture | null = null;
    try {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.32;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(
        container.clientWidth || window.innerWidth,
        container.clientHeight || window.innerHeight
      );
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.appendChild(renderer.domElement);

      scene = new THREE.Scene();
      scene.background = new THREE.Color(0x04060b);
      scene.fog = new THREE.FogExp2(0x04060b, 0.0155);

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = envTexture;
      pmremGenerator.dispose();
    } catch {
      try {
        envTexture?.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      } catch {
        // Ignore cleanup errors on failed WebGL init
      }
      return;
    }

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(48, width / Math.max(1, height), 0.1, 140);
    camera.position.set(0, 1.25, 13.6);
    camera.lookAt(0, -0.55, -2.5);

    // Colorful multi-point Option Trading studio lighting rig
    const ambientLight = new THREE.AmbientLight(0x94a3b8, 0.6);
    scene.add(ambientLight);
    const hemiLight = new THREE.HemisphereLight(0x38bdf8, 0x05070c, 1.25);
    scene.add(hemiLight);
    const keyLight = new THREE.DirectionalLight(0x00e676, 1.65);
    keyLight.position.set(8, 11, 9);
    scene.add(keyLight);
    const cyanFill = new THREE.DirectionalLight(0x38bdf8, 1.45);
    cyanFill.position.set(-9, 6, 7);
    scene.add(cyanFill);
    const rimLight = new THREE.DirectionalLight(0xff3b5c, 1.1);
    rimLight.position.set(-7, -1, -10);
    scene.add(rimLight);
    const goldRim = new THREE.DirectionalLight(0xfbbf24, 0.75);
    goldRim.position.set(9, 2, -9);
    scene.add(goldRim);

    const disposableGeometries: THREE.BufferGeometry[] = [];
    const disposableMaterials: THREE.Material[] = [];

    // 1. 3D Perspective Horizon Floor Grid (Electric Cyan + Emerald Option Depth Grid)
    const primaryGridVerts: number[] = [];
    const accentGridVerts: number[] = [];
    const gridMinX = -36;
    const gridMaxX = 36;
    const gridMinZ = -28;
    const gridMaxZ = 10;
    const floorY = -3.45;
    let xIdx = 0;
    for (let x = gridMinX; x <= gridMaxX; x += 2) {
      if (xIdx % 3 === 0) {
        accentGridVerts.push(x, floorY + 0.005, gridMinZ, x, floorY + 0.005, gridMaxZ);
      } else {
        primaryGridVerts.push(x, floorY, gridMinZ, x, floorY, gridMaxZ);
      }
      xIdx += 1;
    }
    let zIdx = 0;
    for (let z = gridMinZ; z <= gridMaxZ; z += 1.65) {
      if (zIdx % 3 === 0) {
        accentGridVerts.push(gridMinX, floorY + 0.005, z, gridMaxX, floorY + 0.005, z);
      } else {
        primaryGridVerts.push(gridMinX, floorY, z, gridMaxX, floorY, z);
      }
      zIdx += 1;
    }

    const primaryGridGeo = new THREE.BufferGeometry();
    primaryGridGeo.setAttribute('position', new THREE.Float32BufferAttribute(primaryGridVerts, 3));
    const primaryGridMat = new THREE.LineBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.34,
    });
    disposableGeometries.push(primaryGridGeo);
    disposableMaterials.push(primaryGridMat);
    scene.add(new THREE.LineSegments(primaryGridGeo, primaryGridMat));

    const accentGridGeo = new THREE.BufferGeometry();
    accentGridGeo.setAttribute('position', new THREE.Float32BufferAttribute(accentGridVerts, 3));
    const accentGridMat = new THREE.LineBasicMaterial({
      color: 0x00e676,
      transparent: true,
      opacity: 0.28,
    });
    disposableGeometries.push(accentGridGeo);
    disposableMaterials.push(accentGridMat);
    scene.add(new THREE.LineSegments(accentGridGeo, accentGridMat));

    // Luminous Strike-Price Horizon Rail at mid-depth
    const strikeGeo = new THREE.BufferGeometry();
    strikeGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-24, 0.25, -4.2, 24, 0.25, -4.2], 3)
    );
    const strikeMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.38,
    });
    disposableGeometries.push(strikeGeo);
    disposableMaterials.push(strikeMat);
    scene.add(new THREE.LineSegments(strikeGeo, strikeMat));

    // 2. Primary Foreground Call Momentum 3D Ribbon (Vivid Emerald) + Area Curtain
    const lineCount = 60;
    const linePoints: THREE.Vector3[] = [];
    const baseWaveValues: number[] = [];
    for (let i = 0; i < lineCount; i += 1) {
      const t = i / (lineCount - 1);
      const x = THREE.MathUtils.lerp(-19.0, 19.0, t);
      const val =
        Math.sin(t * Math.PI * 4.8) * 0.96 +
        Math.cos(t * Math.PI * 10.6 + 0.5) * 0.45 +
        Math.sin(t * Math.PI * 2.2) * 0.6 -
        0.85;
      baseWaveValues.push(val);
      linePoints.push(new THREE.Vector3(x, val, -0.75));
    }

    const ribbonPositions = new Float32Array(lineCount * 2 * 3);
    const ribbonIndices: number[] = [];
    const ribbonThickness = 0.095;
    for (let i = 0; i < lineCount; i += 1) {
      const p = linePoints[i];
      const topIdx = i * 2;
      const botIdx = i * 2 + 1;
      ribbonPositions[topIdx * 3] = p.x;
      ribbonPositions[topIdx * 3 + 1] = p.y + ribbonThickness * 0.5;
      ribbonPositions[topIdx * 3 + 2] = p.z;
      ribbonPositions[botIdx * 3] = p.x;
      ribbonPositions[botIdx * 3 + 1] = p.y - ribbonThickness * 0.5;
      ribbonPositions[botIdx * 3 + 2] = p.z;
      if (i < lineCount - 1) {
        ribbonIndices.push(topIdx, botIdx, topIdx + 2);
        ribbonIndices.push(botIdx, botIdx + 2, topIdx + 2);
      }
    }
    const ribbonGeo = new THREE.BufferGeometry();
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3));
    ribbonGeo.setIndex(ribbonIndices);
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: 0x00ff88,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
    });
    disposableGeometries.push(ribbonGeo);
    disposableMaterials.push(ribbonMat);
    scene.add(new THREE.Mesh(ribbonGeo, ribbonMat));

    const areaPositions = new Float32Array(lineCount * 2 * 3);
    const areaIndices: number[] = [];
    for (let i = 0; i < lineCount; i += 1) {
      const p = linePoints[i];
      const topIdx = i * 2;
      const botIdx = i * 2 + 1;
      areaPositions[topIdx * 3] = p.x;
      areaPositions[topIdx * 3 + 1] = p.y;
      areaPositions[topIdx * 3 + 2] = p.z - 0.04;
      areaPositions[botIdx * 3] = p.x;
      areaPositions[botIdx * 3 + 1] = floorY;
      areaPositions[botIdx * 3 + 2] = p.z - 0.04;
      if (i < lineCount - 1) {
        areaIndices.push(topIdx, botIdx, topIdx + 2);
        areaIndices.push(botIdx, botIdx + 2, topIdx + 2);
      }
    }
    const areaGeo = new THREE.BufferGeometry();
    areaGeo.setAttribute('position', new THREE.BufferAttribute(areaPositions, 3));
    areaGeo.setIndex(areaIndices);
    const areaMat = new THREE.MeshBasicMaterial({
      color: 0x00c853,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    disposableGeometries.push(areaGeo);
    disposableMaterials.push(areaMat);
    scene.add(new THREE.Mesh(areaGeo, areaMat));

    // Secondary Electric Cyan Index Ribbon + Soft Cyan Curtain
    const secBaseValues: number[] = [];
    const secRibbonPositions = new Float32Array(lineCount * 2 * 3);
    const secRibbonIndices: number[] = [];
    const secAreaPositions = new Float32Array(lineCount * 2 * 3);
    const secAreaIndices: number[] = [];
    for (let i = 0; i < lineCount; i += 1) {
      const t = i / (lineCount - 1);
      const x = THREE.MathUtils.lerp(-20.5, 20.5, t);
      const val =
        Math.cos(t * Math.PI * 4.2 + 1.1) * 0.88 +
        Math.sin(t * Math.PI * 9.0) * 0.36 -
        0.15;
      secBaseValues.push(val);
      const topIdx = i * 2;
      const botIdx = i * 2 + 1;

      secRibbonPositions[topIdx * 3] = x;
      secRibbonPositions[topIdx * 3 + 1] = val + 0.045;
      secRibbonPositions[topIdx * 3 + 2] = -4.8;
      secRibbonPositions[botIdx * 3] = x;
      secRibbonPositions[botIdx * 3 + 1] = val - 0.045;
      secRibbonPositions[botIdx * 3 + 2] = -4.8;

      secAreaPositions[topIdx * 3] = x;
      secAreaPositions[topIdx * 3 + 1] = val;
      secAreaPositions[topIdx * 3 + 2] = -4.85;
      secAreaPositions[botIdx * 3] = x;
      secAreaPositions[botIdx * 3 + 1] = floorY;
      secAreaPositions[botIdx * 3 + 2] = -4.85;

      if (i < lineCount - 1) {
        secRibbonIndices.push(topIdx, botIdx, topIdx + 2);
        secRibbonIndices.push(botIdx, botIdx + 2, topIdx + 2);
        secAreaIndices.push(topIdx, botIdx, topIdx + 2);
        secAreaIndices.push(botIdx, botIdx + 2, topIdx + 2);
      }
    }
    const secRibbonGeo = new THREE.BufferGeometry();
    secRibbonGeo.setAttribute('position', new THREE.BufferAttribute(secRibbonPositions, 3));
    secRibbonGeo.setIndex(secRibbonIndices);
    const secRibbonMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
    });
    disposableGeometries.push(secRibbonGeo);
    disposableMaterials.push(secRibbonMat);
    scene.add(new THREE.Mesh(secRibbonGeo, secRibbonMat));

    const secAreaGeo = new THREE.BufferGeometry();
    secAreaGeo.setAttribute('position', new THREE.BufferAttribute(secAreaPositions, 3));
    secAreaGeo.setIndex(secAreaIndices);
    const secAreaMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    disposableGeometries.push(secAreaGeo);
    disposableMaterials.push(secAreaMat);
    scene.add(new THREE.Mesh(secAreaGeo, secAreaMat));

    // Third Amber/Gold Option Strike Target Ribbon in background depth
    const goldBaseValues: number[] = [];
    const goldRibbonPositions = new Float32Array(lineCount * 2 * 3);
    const goldRibbonIndices: number[] = [];
    for (let i = 0; i < lineCount; i += 1) {
      const t = i / (lineCount - 1);
      const x = THREE.MathUtils.lerp(-22.0, 22.0, t);
      const val =
        Math.sin(t * Math.PI * 3.1 + 2.2) * 0.72 +
        Math.cos(t * Math.PI * 7.4) * 0.28 +
        0.55;
      goldBaseValues.push(val);
      const topIdx = i * 2;
      const botIdx = i * 2 + 1;
      goldRibbonPositions[topIdx * 3] = x;
      goldRibbonPositions[topIdx * 3 + 1] = val + 0.028;
      goldRibbonPositions[topIdx * 3 + 2] = -6.8;
      goldRibbonPositions[botIdx * 3] = x;
      goldRibbonPositions[botIdx * 3 + 1] = val - 0.028;
      goldRibbonPositions[botIdx * 3 + 2] = -6.8;
      if (i < lineCount - 1) {
        goldRibbonIndices.push(topIdx, botIdx, topIdx + 2);
        goldRibbonIndices.push(botIdx, botIdx + 2, topIdx + 2);
      }
    }
    const goldRibbonGeo = new THREE.BufferGeometry();
    goldRibbonGeo.setAttribute('position', new THREE.BufferAttribute(goldRibbonPositions, 3));
    goldRibbonGeo.setIndex(goldRibbonIndices);
    const goldRibbonMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
    });
    disposableGeometries.push(goldRibbonGeo);
    disposableMaterials.push(goldRibbonMat);
    scene.add(new THREE.Mesh(goldRibbonGeo, goldRibbonMat));

    // 3. Vivid 3D Instanced Call/Put Candlesticks (Bodies + Wicks)
    const candleCount = 48;
    const bodyGeo = new THREE.BoxGeometry(0.34, 1, 0.34);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.45,
      transparent: true,
      opacity: 0.9,
    });
    const wickGeo = new THREE.CylinderGeometry(0.032, 0.032, 1, 6);
    const wickMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.35,
      transparent: true,
      opacity: 0.82,
    });
    disposableGeometries.push(bodyGeo, wickGeo);
    disposableMaterials.push(bodyMat, wickMat);

    const candleBodies = new THREE.InstancedMesh(bodyGeo, bodyMat, candleCount);
    const candleWicks = new THREE.InstancedMesh(wickGeo, wickMat, candleCount);
    candleBodies.frustumCulled = false;
    candleWicks.frustumCulled = false;

    const candleSeeds: CandleSeed[] = [];
    let runningLevel = -0.95;
    for (let i = 0; i < candleCount; i += 1) {
      const t = i / (candleCount - 1);
      const x = THREE.MathUtils.lerp(-18.2, 18.2, t);
      const z = -2.95 + Math.sin(i * 0.55) * 0.65;
      const step = Math.sin(i * 0.76) * 0.66 + Math.cos(i * 1.37) * 0.38;
      const open = runningLevel;
      const close = THREE.MathUtils.clamp(open + step, -2.5, 1.55);
      runningLevel = close;
      const bullish = close >= open;

      candleSeeds.push({
        x,
        z,
        baseOpen: open,
        baseClose: close,
        phase: i * 0.43,
        amp: 0.1 + (i % 4) * 0.035,
        bullish,
      });

      _color.setHex(bullish ? 0x00ff88 : 0xff2e54);
      candleBodies.setColorAt(i, _color);
      _color.setHex(bullish ? 0x34d399 : 0xfb7185);
      candleWicks.setColorAt(i, _color);
    }
    if (candleBodies.instanceColor) candleBodies.instanceColor.needsUpdate = true;
    if (candleWicks.instanceColor) candleWicks.instanceColor.needsUpdate = true;
    scene.add(candleBodies);
    scene.add(candleWicks);

    // 4. Floating Colorful Option Market Data Nodes (Particles)
    const particleCount = 110;
    const particlePositions = new Float32Array(particleCount * 3);
    const particleColors = new Float32Array(particleCount * 3);
    const particleSeeds: { baseX: number; baseY: number; z: number; speed: number; phase: number }[] = [];
    const palette = [0x00ff88, 0x38bdf8, 0xfbbf24, 0xff2e54];
    for (let i = 0; i < particleCount; i += 1) {
      const px = ((i * 73) % 40) - 20 + Math.sin(i) * 0.7;
      const py = ((i * 37) % 9) - 3.0;
      const pz = -1.5 - (i % 10) * 1.1;
      particleSeeds.push({
        baseX: px,
        baseY: py,
        z: pz,
        speed: 0.25 + (i % 5) * 0.08,
        phase: i * 0.61,
      });
      particlePositions[i * 3] = px;
      particlePositions[i * 3 + 1] = py;
      particlePositions[i * 3 + 2] = pz;

      _color.setHex(palette[i % palette.length]);
      particleColors[i * 3] = _color.r;
      particleColors[i * 3 + 1] = _color.g;
      particleColors[i * 3 + 2] = _color.b;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    particleGeo.setAttribute('color', new THREE.BufferAttribute(particleColors, 3));
    const particleMat = new THREE.PointsMaterial({
      size: 0.14,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    disposableGeometries.push(particleGeo);
    disposableMaterials.push(particleMat);
    scene.add(new THREE.Points(particleGeo, particleMat));

    // Subtle pointer parallax target
    let targetCamX = 0;
    let targetCamY = 1.25;
    const handlePointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
      targetCamX = nx * 0.78;
      targetCamY = 1.25 - ny * 0.34;
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    let frameId = 0;
    let disposed = false;
    const startTime = performance.now();
    let prevTime = startTime;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext | null;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const renderFrame = (renderNow: number) => {
      const delta = Math.min(0.1, (renderNow - prevTime) / 1000);
      prevTime = renderNow;
      const elapsed = (renderNow - startTime) / 1000;

      // Damped subtle camera motion
      camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamX, 3.2, delta);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamY, 3.2, delta);
      camera.lookAt(0, -0.55, -2.5);

      // Animate primary emerald ribbon + area curtain
      const ribAttr = ribbonGeo.attributes.position as THREE.BufferAttribute;
      const areaAttr = areaGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < lineCount; i += 1) {
        const y =
          baseWaveValues[i] +
          Math.sin(elapsed * 0.95 + i * 0.28) * 0.18 +
          Math.cos(elapsed * 0.55 - i * 0.15) * 0.1;
        ribAttr.setY(i * 2, y + ribbonThickness * 0.5);
        ribAttr.setY(i * 2 + 1, y - ribbonThickness * 0.5);
        areaAttr.setY(i * 2, y);
      }
      ribAttr.needsUpdate = true;
      areaAttr.needsUpdate = true;

      // Animate secondary cyan ribbon + curtain
      const secAttr = secRibbonGeo.attributes.position as THREE.BufferAttribute;
      const secAreaAttr = secAreaGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < lineCount; i += 1) {
        const y = secBaseValues[i] + Math.cos(elapsed * 0.78 + i * 0.22) * 0.15;
        secAttr.setY(i * 2, y + 0.045);
        secAttr.setY(i * 2 + 1, y - 0.045);
        secAreaAttr.setY(i * 2, y);
      }
      secAttr.needsUpdate = true;
      secAreaAttr.needsUpdate = true;

      // Animate gold strike wave
      const goldAttr = goldRibbonGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < lineCount; i += 1) {
        const y = goldBaseValues[i] + Math.sin(elapsed * 0.62 + i * 0.19) * 0.12;
        goldAttr.setY(i * 2, y + 0.028);
        goldAttr.setY(i * 2 + 1, y - 0.028);
      }
      goldAttr.needsUpdate = true;

      // Animate 3D candlesticks gently breathing & spinning slowly
      for (let i = 0; i < candleCount; i += 1) {
        const seed = candleSeeds[i];
        const drift = Math.sin(elapsed * 1.18 + seed.phase) * seed.amp;
        const bodyCenterY = (seed.baseOpen + seed.baseClose) * 0.5 + drift;
        const bodyHeight = Math.max(
          0.3,
          Math.abs(seed.baseClose - seed.baseOpen) + Math.abs(drift) * 0.55
        );
        const wickHeight = bodyHeight + 0.58;

        _dummy.position.set(seed.x, bodyCenterY, seed.z);
        _dummy.rotation.set(0, elapsed * 0.22 + seed.phase * 0.25, 0);
        _dummy.scale.set(1, bodyHeight, 1);
        _dummy.updateMatrix();
        candleBodies.setMatrixAt(i, _dummy.matrix);

        _dummy.position.set(seed.x, bodyCenterY, seed.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(1, wickHeight, 1);
        _dummy.updateMatrix();
        candleWicks.setMatrixAt(i, _dummy.matrix);
      }
      candleBodies.instanceMatrix.needsUpdate = true;
      candleWicks.instanceMatrix.needsUpdate = true;

      // Animate drifting colorful market particles
      const partAttr = particleGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < particleCount; i += 1) {
        const s = particleSeeds[i];
        partAttr.setX(i, s.baseX + Math.sin(elapsed * s.speed + s.phase) * 0.35);
        partAttr.setY(i, s.baseY + Math.cos(elapsed * s.speed * 0.8 + s.phase) * 0.28);
      }
      partAttr.needsUpdate = true;

      renderer.render(scene, camera);
    };

    const safeRenderFrame = (renderNow: number) => {
      try {
        renderFrame(renderNow);
      } catch {
        disposed = true;
      }
    };

    const handleResize = () => {
      if (!container || disposed) return;
      try {
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
        safeRenderFrame(performance.now());
      } catch {
        disposed = true;
      }
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => handleResize())
        : null;
    resizeObserver?.observe(container);

    const tick = () => {
      if (disposed) return;
      safeRenderFrame(performance.now());
      if (disposed) return;
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      for (const geo of disposableGeometries) geo.dispose();
      for (const mat of disposableMaterials) mat.dispose();
      envTexture?.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="three-trading-bg"
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0 bg-[#04060b]"
    />
  );
};
