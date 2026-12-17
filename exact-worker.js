// proved=true のときだけ最小値が確定している。
(function () {
  let solver = typeof ExactSolver !== "undefined" ? ExactSolver : null;
  let post = null;
  let setHandler = null;
  if (typeof self !== "undefined" && typeof window === "undefined" &&
      typeof self.postMessage === "function") {
    if (!solver && typeof importScripts === "function") {
      importScripts("exact-solver.js");
      solver = self.ExactSolver;
    }
    post = message => self.postMessage(message);
    setHandler = handler => { self.onmessage = event => handler(event.data); };
  } else if (typeof require === "function") {
    const { parentPort } = require("node:worker_threads");
    solver = require("./exact-solver.js");
    post = message => parentPort.postMessage(message);
    setHandler = handler => parentPort.on("message", handler);
  }
  if (!post) return;

  setHandler(message => {
    const { id, type } = message;
    try {
      if (message.timeLimitMs === null) message.timeLimitMs = Infinity;
      let result;
      const progress = info => post({ id, type: "progress", ...info });
      if (type === "prepare") {
        result = solver.solveExact(message.container, message.items, {
          stability: message.stability,
          timeLimitMs: message.timeLimitMs ?? 30000,
          heuristicBudgetMs: message.heuristicBudgetMs,
          seed: message.seed ?? 0,
          prepareOnly: true,
          onProgress: progress
        });
      } else if (type === "heuristic") {
        result = solver.runHeuristic(message.container, message.items, {
          stability: message.stability,
          target: message.target,
          binTypes: message.binTypes,
          seed: message.seed ?? 0,
          timeLimitMs: message.timeLimitMs ?? 2000
        });
      } else if (type === "compositions") {
        result = solver.compositionsFor(message.container, message.k);
      } else if (type === "split") {
        result = solver.splitTasks(message.container, message.items, {
          stability: message.stability,
          binTypes: message.binTypes,
          targetTasks: message.targetTasks,
          timeLimitMs: message.timeLimitMs ?? 30000
        });
      } else if (type === "subtree") {
        result = solver.solveSubtree(message.container, message.items, {
          stability: message.stability,
          k: message.k,
          binTypes: message.binTypes,
          prefix: message.prefix,
          filter: message.filter,
          timeLimitMs: message.timeLimitMs ?? 30000,
          onProgress: nodes => progress({ nodes })
        });
      } else {
        result = solver.solveExact(message.container, message.items, {
          stability: message.stability,
          timeLimitMs: message.timeLimitMs ?? 30000,
          seed: message.seed ?? 0,
          onProgress: progress
        });
      }
      post({ id, type: "result", result });
    } catch (error) {
      post({
        id, type: "error",
        message: String(error && error.message || error)
      });
    }
  });
})();
