const port = Number(process.env.MOON_EXAMPLE_PORT ?? 8765);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Set MOON_EXAMPLE_PORT to the port of the local fixture server.');
}
const workshopURL = `http://127.0.0.1:${port}/fixture.html`;

const task = await moon.createTask('Compare two workshop pages');
const first = task.page();
await first.goto(`${workshopURL}?copy=first`);
const second = await task.newPage(`${workshopURL}?copy=second`);
const snapshots = await Promise.all([first, second].map(async page => {
  await page.wait();
  return page.snapshot();
}));
if (!snapshots.every(snapshot => snapshot.elements.some(row => row.name === 'Moon local workshop'))) {
  throw new Error('The expected workshop heading is missing from one or more pages.');
}
await task.cleanup(['p2']);
const handles = (await task.pages()).map(page => page.page);
if (handles.length !== 1 || handles[0] !== 'p1') throw new Error('Expected only p1 after cleanup.');
await task.close();
console.log(JSON.stringify({ taskId: task.id, closed: ['p2', 'p1'] }));
