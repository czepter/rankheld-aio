/**
 * Stands in for the Lighthouse child process. The CWV suites script its results
 * through their `fetch` stub: a response body is the Lighthouse result, a status
 * that is not ok is a failed run.
 */
export async function runInLighthouseProcess({ url }: { url: string }) {
  const response = await fetch("http://browserless.test/performance", {
    method: "POST",
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    throw new Error(
      `Browserless error: ${response.status} ${response.statusText}`,
    );
  }
  return response.json();
}
