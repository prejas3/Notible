type WriteEvent = { id: string; type: string; event: string; previousProps?: string };

export async function startMcpWriteEvents({
  pluginsLoaded, onPluginError, signal, ready, subscribe, take, emit, changed,
}: {
  pluginsLoaded: Promise<void>;
  onPluginError: (error: unknown) => void;
  signal: AbortSignal;
  ready: () => void;
  subscribe: (wake: () => void) => Promise<() => void>;
  take: () => Promise<WriteEvent[]>;
  emit: (event: string, payload: Omit<WriteEvent, "event">) => void;
  changed: () => void;
}): Promise<void> {
  await pluginsLoaded.catch((error) => {
    if (!signal.aborted) onPluginError(error);
  });
  if (signal.aborted) return;
  ready();

  let reading = Promise.resolve();
  const wake = () => {
    reading = reading.then(async () => {
      if (signal.aborted) return;
      const writes = await take();
      for (const { event, ...payload } of writes) emit(event, payload);
      if (writes.length) changed();
    }).catch(() => {
      // A later wake can retry a failed native read.
    });
  };
  const unlisten = await subscribe(wake);
  if (signal.aborted) {
    unlisten();
    return;
  }
  signal.addEventListener("abort", unlisten, { once: true });
  // CCS/1 RULE: subscribe before replay so a concurrent native write cannot miss its wake.
  wake();
}
