const INTERACTIVE_SELECTOR = [
  'button:not(:disabled)',
  'a[href]',
  '[role="button"]',
  '[role="tab"]',
  'label',
  'select',
  'input[type="range"]',
  'input[type="checkbox"]',
  'input[type="color"]',
  '.dropzone',
  '.track-card',
  '.practice-card',
].join(',');

const TEXT_INPUT_SELECTOR = 'input[type="text"], input[type="number"], input[type="search"], textarea';

export interface CustomCursorHandle {
  dispose(): void;
}

export function initCustomCursor(): CustomCursorHandle {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { dispose() {} };
  }

  const finePointer = window.matchMedia?.('(pointer: fine)').matches ?? true;
  if (!finePointer) {
    return { dispose() {} };
  }

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  const layer = document.createElement('div');
  layer.className = 'ns-cursor-layer';
  layer.setAttribute('aria-hidden', 'true');

  const ring = document.createElement('div');
  ring.className = 'ns-cursor-ring';
  layer.appendChild(ring);

  const pulse = document.createElement('div');
  pulse.className = 'ns-cursor-pulse';
  layer.appendChild(pulse);

  document.body.appendChild(layer);

  let targetX = -100;
  let targetY = -100;
  let currentX = -100;
  let currentY = -100;
  let visible = false;
  let rafId = 0;
  let pulseTimer = 0;

  const setVisible = (next: boolean): void => {
    if (visible === next) return;
    visible = next;
    ring.classList.toggle('is-visible', visible);
  };

  const updateHoverState = (target: EventTarget | null): void => {
    if (!(target instanceof Element)) {
      ring.classList.remove('is-interactive', 'is-text');
      return;
    }
    const isText = Boolean(target.closest(TEXT_INPUT_SELECTOR));
    const isInteractive = !isText && Boolean(target.closest(INTERACTIVE_SELECTOR));
    ring.classList.toggle('is-text', isText);
    ring.classList.toggle('is-interactive', isInteractive);
  };

  const renderFrame = (): void => {
    rafId = 0;
    const dx = targetX - currentX;
    const dy = targetY - currentY;
    if (reducedMotion || (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25)) {
      currentX = targetX;
      currentY = targetY;
    } else {
      currentX += dx * 0.28;
      currentY += dy * 0.28;
      rafId = window.requestAnimationFrame(renderFrame);
    }
    ring.style.transform = `translate3d(${currentX.toFixed(1)}px, ${currentY.toFixed(1)}px, 0)`;
  };

  const scheduleFrame = (): void => {
    if (!rafId) {
      rafId = window.requestAnimationFrame(renderFrame);
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || document.pointerLockElement) {
      setVisible(false);
      return;
    }
    targetX = event.clientX;
    targetY = event.clientY;
    if (!visible) {
      currentX = targetX;
      currentY = targetY;
      setVisible(true);
    }
    updateHoverState(event.target);
    scheduleFrame();
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || document.pointerLockElement) return;
    ring.classList.add('is-pressed');
    if (reducedMotion) return;

    pulse.style.transform = `translate3d(${event.clientX.toFixed(1)}px, ${event.clientY.toFixed(1)}px, 0)`;
    pulse.classList.remove('is-active');
    // Trigger reflow so consecutive rapid clicks restart the ripple cleanly
    void pulse.offsetWidth;
    pulse.classList.add('is-active');
    window.clearTimeout(pulseTimer);
    pulseTimer = window.setTimeout(() => {
      pulse.classList.remove('is-active');
    }, 280);
  };

  const onPointerUp = (): void => {
    ring.classList.remove('is-pressed');
  };

  const onPointerLeave = (): void => {
    ring.classList.remove('is-pressed', 'is-interactive', 'is-text');
    setVisible(false);
  };

  const onPointerLockChange = (): void => {
    if (document.pointerLockElement) {
      ring.classList.remove('is-pressed', 'is-interactive', 'is-text');
      setVisible(false);
    }
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
  window.addEventListener('blur', onPointerLeave);
  document.addEventListener('pointerlockchange', onPointerLockChange);

  return {
    dispose(): void {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.clearTimeout(pulseTimer);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('blur', onPointerLeave);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      layer.remove();
    },
  };
}
