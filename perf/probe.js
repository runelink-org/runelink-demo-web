// Runs before the app in the page that perf/run.mjs serves: counts what the
// app does, uses it as a person would, and reports back.
(() => {
  const { storage, channelPaths, threadPath, post } = window.perfConfig;
  for (const [key, value] of Object.entries(storage)) {
    localStorage.setItem(key, value);
  }

  const zero = () => ({ blocked: 0, commits: 0, renders: 0, requests: 0 });
  let counts = zero();
  let components = {};
  let lastActivity = performance.now();

  // React reports each commit to this, in production builds too. The flag on
  // each component that rendered is there for React DevTools.
  const PERFORMED_WORK = 1;
  // Leaves out memo wrappers, whose components are marked themselves
  const COMPONENT_TAGS = new Set([0, 1, 11, 15]);
  function countRenders(fiber) {
    for (let child = fiber.child; child !== null; child = child.sibling) {
      if (COMPONENT_TAGS.has(child.tag) && child.flags & PERFORMED_WORK) {
        counts.renders += 1;
        const type = child.type.render ?? child.type;
        components[type.name] = (components[type.name] ?? 0) + 1;
      }
      // React keeps the children of a component that had nothing to render
      if (child.child !== child.alternate?.child) countRenders(child);
    }
  }
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject: () => 1,
    onCommitFiberUnmount() {},
    onCommitFiberRoot(_, root) {
      counts.commits += 1;
      lastActivity = performance.now();
      countRenders(root.current);
    },
  };

  const onMessage = () => {
    lastActivity = performance.now();
  };
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    counts.requests += 1;
    lastActivity = performance.now();
    this.addEventListener("message", onMessage);
    send.call(this, data);
  };
  new PerformanceObserver((list) => {
    for (const task of list.getEntries()) counts.blocked += task.duration;
  }).observe({ type: "longtask", buffered: true });

  const until = async (isDone) => {
    const deadline = performance.now() + 30_000;
    while (!isDone()) {
      if (performance.now() > deadline) throw new Error(`Timed out: ${isDone}`);
      // Animation frames stop in a page that isn't shown
      await new Promise((resolve) => setTimeout(resolve, 4));
    }
  };
  const messages = () => [...document.querySelectorAll("[data-message-id]")];
  const results = {};
  // Measures the time until `isDone`, and the counts until the app is idle
  async function step(name, start, isDone, startedAt = performance.now()) {
    await start();
    await until(isDone);
    const time = performance.now() - startedAt;
    await until(() => performance.now() - lastActivity > 700);
    const top = Object.entries(components).sort((a, b) => b[1] - a[1]);
    results[name] = { time, ...counts, components: top.slice(0, 12) };
    counts = zero();
    components = {};
  }

  async function run() {
    await step(
      "Load the app",
      () => {},
      () => messages().length > 0,
      0
    );
    const open = (path) => () =>
      document.querySelector(`a[href="${path}"]`).click();
    // Its messages aren't those of the channel shown before
    const isOther = (shown) => () =>
      messages().length > 0 &&
      messages().every((row) => !shown.has(row.dataset.messageId));
    const shown = () => new Set(messages().map((row) => row.dataset.messageId));
    await step("Open a channel", open(channelPaths[1]), isOther(shown()));
    await step("Return to a channel", open(channelPaths[0]), isOther(shown()));

    const receive = (name, url) => {
      const before = shown();
      return step(
        name,
        () =>
          Promise.all(
            Array.from({ length: 50 }, (_, index) =>
              fetch(url, {
                method: "POST",
                headers: post.headers,
                body: JSON.stringify({
                  ...post.body,
                  body: `Message ${index}`,
                }),
              })
            )
          ),
        () =>
          messages().filter((row) => !before.has(row.dataset.messageId))
            .length >= 50
      );
    };
    await receive("Receive 50 messages", post.channelUrl);

    const openThread = () => {
      history.pushState(null, "", threadPath);
      dispatchEvent(new PopStateEvent("popstate"));
    };
    await step("Open a thread", openThread, isOther(shown()));
    await receive("Receive 50 replies", post.threadUrl);
  }

  addEventListener("load", async () => {
    const error = await run().then(
      () => undefined,
      (cause) => String(cause)
    );
    const response = await fetch("/perf-result", {
      method: "POST",
      body: JSON.stringify({ error, results }),
    });
    const { next } = await response.json();
    if (next) location.href = next;
    else document.body.textContent = "Done";
  });
})();
