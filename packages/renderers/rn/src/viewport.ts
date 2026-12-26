import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { AccessibilityInfo, type View } from 'react-native';

type Range = Readonly<{ top: number; bottom: number }>;
type Listener = (range: Range) => void;

export interface SupramarkViewport {
  /** Visible bounds in layout points relative to the Markdown root. */
  update(range: Range): void;
  /** Immediately replays the last known range to new subscribers. */
  subscribe(listener: Listener): () => void;
}

export function createSupramarkViewport(): SupramarkViewport {
  const listeners = new Set<Listener>();
  let current: Range | undefined;
  return {
    update({ top, bottom }) {
      if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom <= top) {
        throw new RangeError('Expected finite viewport bounds with bottom > top');
      }
      if (current?.top === top && current.bottom === bottom) return;
      current = { top, bottom };
      for (const listener of listeners) listener(current);
    },
    subscribe(listener) {
      listeners.add(listener);
      if (current) listener(current);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

interface DocumentViewport {
  root: RefObject<View | null>;
  observe: (measure: () => void) => () => void;
  onLayout: () => void;
  viewport: SupramarkViewport;
}

export const ViewportContext = createContext<DocumentViewport | null>(null);

export function useDocumentViewport(viewport?: SupramarkViewport) {
  const root = useRef<View>(null);
  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    if (!viewport) return;
    let pending = true;
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', enabled => {
      pending = false;
      setScreenReader(enabled);
    });
    // When the platform cannot report accessibility state, expose the whole document.
    AccessibilityInfo.isScreenReaderEnabled().then(
      enabled => {
        if (pending) setScreenReader(enabled);
      },
      () => {
        if (pending) setScreenReader(true);
      }
    );
    return () => {
      pending = false;
      subscription.remove();
    };
  }, [viewport]);
  return useMemo(
    () => (viewport && !screenReader ? createScope(root, viewport) : null),
    [viewport, screenReader]
  );
}

// Each pending box observes just the containers on its path to the document root.
function createScope(
  root: DocumentViewport['root'],
  viewport: SupramarkViewport,
  parent?: DocumentViewport
): DocumentViewport {
  const measurements = new Set<() => void>();
  return {
    root,
    viewport,
    observe: measure => {
      measurements.add(measure);
      const detach = parent?.observe(measure);
      return () => {
        measurements.delete(measure);
        detach?.();
      };
    },
    onLayout: () => {
      for (const measure of measurements) measure();
    },
  };
}

export function useBlockViewport() {
  const parent = useContext(ViewportContext);
  return useMemo(() => parent && createScope(parent.root, parent.viewport, parent), [parent]);
}

function observeBox(context: DocumentViewport, view: View, root: View, show: () => void) {
  let version = 0;
  let bounds: Range | undefined;
  let range: Range | undefined;
  function check() {
    if (!range || !bounds) return;
    const margin = range.bottom - range.top;
    if (bounds.bottom >= range.top - margin && bounds.top <= range.bottom + margin) show();
  }
  function measure() {
    const request = ++version;
    const fallback = () => {
      if (request === version) show();
    };
    view.measureLayout(
      root,
      (_, y, _width, height) => {
        if (request !== version) return;
        if (!Number.isFinite(y) || !Number.isFinite(height) || height <= 0) return fallback();
        bounds = { top: y, bottom: y + height };
        check();
      },
      fallback
    );
  }
  const unsubscribe = context.viewport.subscribe(next => {
    range = next;
    check();
  });
  // Invalidate immediately, but combine notifications from the same layout pass.
  function invalidate() {
    bounds = undefined;
    const request = ++version;
    queueMicrotask(() => {
      if (request === version) measure();
    });
  }
  const detach = context.observe(invalidate);
  measure();
  return {
    measure: invalidate,
    stop() {
      version++;
      detach();
      unsubscribe();
    },
  };
}

/** Only pending diagrams listen to scroll updates. Native measurements happen on layout. */
export function useDiagramVisibility(renderKey: string | null) {
  const context = useContext(ViewportContext);
  const box = useRef<View>(null);
  // The same React position can receive a different graph, including a new streamed fence.
  const [mountedKey, setMountedKey] = useState<string | null>(null);
  // Forget the previous visit even if a later edit restores that same graph.
  if (mountedKey !== null && mountedKey !== renderKey) setMountedKey(null);
  const visible = !context || mountedKey === renderKey;
  const observer = useRef<ReturnType<typeof observeBox> | null>(null);
  useEffect(() => {
    if (!renderKey || visible) return;
    const view = box.current;
    const root = context.root.current;
    if (!view || !root) {
      setMountedKey(renderKey);
      return;
    }
    const subscription = observeBox(context, view, root, () => setMountedKey(renderKey));
    observer.current = subscription;
    return () => {
      subscription.stop();
      observer.current = null;
    };
  }, [context, renderKey, visible]);
  return {
    visible,
    ref: visible ? undefined : box,
    onLayout: visible ? undefined : () => observer.current?.measure(),
  };
}
