// 探索木を最初の配置で分割し、複数Workerのキューで網羅する。
(function (global) {
  "use strict";

  function startParallelSolve(options) {
    const {
      spawnWorker, container, items, stability, onProgress
    } = options;
    const timeLimitMs = options.timeLimitMs ?? 30000;
    const workerCount = Math.max(1, Math.min(8, options.workerCount || 1));
    const started = Date.now();
    const deadline = started + timeLimitMs;
    const workers = [];
    const pending = new Map();
    let nextId = 1;
    let cancelled = false;
    let resolveCancel;
    const cancelPromise = new Promise(resolve => { resolveCancel = resolve; });
    const state = {
      lowerBound: 1, upperBound: Infinity, bestBins: [],
      bestBinContainers: [], bestVolume: Infinity, impossible: [],
      nodes: 0, roundedInput: false, timedOut: false, proved: false
    };
    const workerNodes = new Map();
    const remainingMs = () => Math.max(0, deadline - Date.now());
    const wireLimit = ms => Number.isFinite(ms) ? ms : null;

    function report(includeBins = false) {
      if (!onProgress) return;
      let nodes = state.nodes;
      for (const n of workerNodes.values()) nodes += n;
      const info = {
        lowerBound: state.lowerBound,
        upperBound: state.upperBound,
        nodes,
        elapsedMs: Date.now() - started,
        roundedInput: state.roundedInput
      };
      if (includeBins && state.bestBins.length) {
        info.bins = state.bestBins;
        info.binContainers = state.bestBinContainers;
        info.totalVolume = state.bestVolume;
      }
      onProgress(info);
    }
    function consider(bins, binContainers, volume) {
      if (!bins || !bins.length) return false;
      const vol = volume ?? (binContainers || []).reduce(
        (sum, c) => sum + c.width * c.depth * c.height, 0);
      if (bins.length > state.upperBound ||
          (bins.length === state.upperBound && vol >= state.bestVolume)) {
        return false;
      }
      state.upperBound = bins.length;
      state.bestBins = bins;
      state.bestBinContainers = binContainers || [];
      state.bestVolume = vol;
      report(true);
      return true;
    }
    function spawn(index) {
      const worker = spawnWorker(index);
      workers.push(worker);
      worker.onmessage = event => {
        const message = event.data || event;
        const entry = pending.get(message.id);
        if (!entry) return;
        if (message.type === "progress") {
          if (entry.onProgress) entry.onProgress(message);
        } else {
          pending.delete(message.id);
          if (message.type === "error") {
            entry.reject(new Error(message.message));
          } else {
            entry.resolve(message.result);
          }
        }
      };
      worker.onerror = () => {
        for (const [id, entry] of pending) {
          if (entry.worker === worker) {
            pending.delete(id);
            entry.reject(new Error("Workerでエラーが発生しました"));
          }
        }
      };
      return worker;
    }
    function call(worker, type, payload, onProg) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject, worker, onProgress: onProg });
        worker.postMessage({ id, type, ...payload });
      });
    }
    function terminateAll() {
      for (const worker of workers) {
        try { worker.terminate(); } catch {}
      }
      workers.length = 0;
    }
    function finish(extra = {}) {
      let nodes = state.nodes;
      for (const n of workerNodes.values()) nodes += n;
      return {
        bins: state.bestBins,
        binContainers: state.bestBinContainers,
        totalVolume: Number.isFinite(state.bestVolume)
          ? state.bestVolume : 0,
        impossible: state.impossible,
        proved: state.proved && !state.roundedInput,
        exact: state.proved && !state.roundedInput,
        lowerBound: state.lowerBound,
        upperBound: state.upperBound,
        nodes,
        timedOut: state.timedOut,
        cancelled,
        roundedInput: state.roundedInput,
        elapsedMs: Date.now() - started,
        ...extra
      };
    }

    async function run() {
      for (let i = 0; i < workerCount; i++) spawn(i);
      const heuristicBudgetMs = Math.min(6000, Math.floor(timeLimitMs * 0.4));
      const prepareLimit = Math.min(
        remainingMs(), heuristicBudgetMs + 2000);
      const prepared = await Promise.all(workers.map((worker, i) =>
        call(worker, "prepare", {
          container, items, stability,
          timeLimitMs: wireLimit(prepareLimit),
          heuristicBudgetMs,
          seed: i
        }, info => {
          state.lowerBound = Math.max(state.lowerBound, info.lowerBound || 1);
          state.roundedInput = state.roundedInput || !!info.roundedInput;
          if (info.bins) {
            consider(info.bins, info.binContainers, info.totalVolume);
          }
          report();
        })));
      for (const result of prepared) {
        state.lowerBound = Math.max(state.lowerBound, result.lowerBound);
        state.roundedInput = state.roundedInput || !!result.roundedInput;
        if (result.impossible && result.impossible.length) {
          state.impossible = result.impossible;
        }
        consider(result.bins, result.binContainers, result.totalVolume);
      }
      report(true);
      if (state.impossible.length) {
        state.proved = true;
        state.lowerBound = Infinity;
        state.upperBound = Infinity;
        return finish();
      }
      if (!state.bestBins.length) {
        state.proved = state.lowerBound === 0;
        return finish();
      }

      const reserveHeuristic = workerCount >= 4;
      const heuristicWorker = reserveHeuristic ? workers[workers.length - 1] : null;
      const subtreeWorkers = workers.slice(1, reserveHeuristic ? -1 : undefined);
      let fullResult = null;
      const fullPromise = call(workers[0], "solve", {
        container, items, stability,
        timeLimitMs: wireLimit(remainingMs()),
        heuristicBudgetMs: 0,
        seed: 0
      }, info => {
        workerNodes.set(workers[0], info.nodes || 0);
        if (info.bins) {
          consider(info.bins, info.binContainers, info.totalVolume);
        }
        report();
      }).then(result => { fullResult = result; }).catch(() => {});
      const applyFull = () => {
        if (!fullResult) return false;
        state.nodes += fullResult.nodes || 0;
        workerNodes.set(workers[0], 0);
        consider(fullResult.bins, fullResult.binContainers,
          fullResult.totalVolume);
        state.lowerBound = Math.max(state.lowerBound, fullResult.lowerBound);
        if (fullResult.proved) {
          state.proved = true;
          return true;
        }
        return false;
      };

      if (!subtreeWorkers.length) {
        await fullPromise;
        applyFull();
        if (!state.proved) state.timedOut = true;
        return finish();
      }
      for (let k = state.lowerBound; k <= state.upperBound; k++) {
        if (Date.now() >= deadline) { state.timedOut = true; break; }
        const compositions = await call(subtreeWorkers[0], "compositions", {
          container, k
        });
        const targets = compositions.filter(comp =>
          k < state.upperBound || comp.volume < state.bestVolume);
        if (targets.length > 100000) {
          await fullPromise;
          applyFull();
          if (!state.proved) state.timedOut = true;
          return finish();
        }
        let allInfeasible = true;
        for (const comp of targets) {
          if (k === state.upperBound && comp.volume >= state.bestVolume) {
            continue;
          }
          if (Date.now() >= deadline) {
            state.timedOut = true;
            allInfeasible = false;
            break;
          }
          const split = await call(subtreeWorkers[0], "split", {
            container, items, stability,
            binTypes: comp.types,
            targetTasks: Math.max(1, subtreeWorkers.length) * 256,
            timeLimitMs: wireLimit(remainingMs())
          });
          if (split.status === "timeout") {
            state.timedOut = true;
            allInfeasible = false;
            break;
          }
          if (split.status === "infeasible") continue;
          const tasks = split.tasks;
          let nextTask = 0;
          let feasible = null;
          let taskTimedOut = false;
          let stopped = false;

          const heuristicLoop = async () => {
            let seed = workerCount;
            while (!stopped && !feasible && Date.now() < deadline) {
              const budget = Math.min(2000, remainingMs());
              if (budget <= 0) break;
              const result = await call(heuristicWorker, "heuristic", {
                container, items, stability, binTypes: comp.types,
                seed: seed++, timeLimitMs: budget
              });
              if (result.status === "feasible" && result.bins.length) {
                consider(result.bins, result.binContainers,
                  result.totalVolume);
                feasible = result;
              }
            }
          };
          const workerLoop = async worker => {
            while (!stopped && !feasible && nextTask < tasks.length) {
              if (Date.now() >= deadline) { taskTimedOut = true; return; }
              const task = tasks[nextTask++];
              workerNodes.set(worker, 0);
              const result = await call(worker, "subtree", {
                container, items, stability, k,
                binTypes: comp.types,
                prefix: task.prefix, filter: task.filter,
                timeLimitMs: wireLimit(remainingMs())
              }, info => {
                workerNodes.set(worker, info.nodes || 0);
                report();
              });
              state.nodes += result.nodes || 0;
              workerNodes.set(worker, 0);
              report();
              if (result.status === "feasible") {
                feasible = result;
                return;
              }
              if (result.status === "timeout") {
                taskTimedOut = true;
                return;
              }
            }
          };
          const loops = subtreeWorkers.map(worker => workerLoop(worker));
          if (heuristicWorker) loops.push(heuristicLoop());
          await Promise.race([
            Promise.all(loops),
            (async () => {
              while (!feasible && !fullResult && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 50));
              }
            })()
          ]);
          stopped = true;
          if (applyFull()) return finish();
          if (feasible) {
            consider(feasible.bins, feasible.binContainers,
              feasible.totalVolume);
            state.lowerBound = k;
            state.proved = true;
            return finish();
          }
          if (taskTimedOut || Date.now() >= deadline) {
            state.timedOut = true;
            allInfeasible = false;
            break;
          }
        }
        if (allInfeasible) {
          if (k === state.upperBound) {
            state.proved = true;
            return finish();
          }
          state.lowerBound = k + 1;
          report();
        }
        if (state.timedOut) break;
      }
      return finish();
    }

    const racers = [run(), cancelPromise.then(() => finish())];
    let hardTimer = null;
    if (Number.isFinite(timeLimitMs)) {
      racers.push(new Promise(resolve => {
        hardTimer = setTimeout(() => {
          state.timedOut = true;
          resolve(finish());
        }, timeLimitMs + 3000);
      }));
    }
    const promise = Promise.race(racers).finally(() => {
      if (hardTimer) clearTimeout(hardTimer);
      terminateAll();
    });

    return {
      promise,
      cancel() {
        cancelled = true;
        terminateAll();
        resolveCancel();
      }
    };
  }

  const api = { startParallelSolve };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.ExactParallel = api;
})(typeof self !== "undefined" ? self : globalThis);
