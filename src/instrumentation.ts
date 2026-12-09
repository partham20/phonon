export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.PHONON_MASTER_KEY) {
    const { startWorker } = await import("./lib/pipeline");
    startWorker();
  }
}
