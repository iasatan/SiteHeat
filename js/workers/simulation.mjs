import { simulate } from "../physics/network.mjs";

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ result: simulate(data, progress => self.postMessage({ progress })) });
  } catch (error) {
    console.error("Simulation failed", error);
    self.postMessage({ error: error.message });
  }
};
