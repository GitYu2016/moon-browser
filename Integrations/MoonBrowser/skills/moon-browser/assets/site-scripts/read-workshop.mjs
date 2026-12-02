const port = Number(process.env.MOON_EXAMPLE_PORT ?? 8765);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Set MOON_EXAMPLE_PORT to the port of the local fixture server.');
}
const workshopURL = `http://127.0.0.1:${port}/fixture.html`;

const task = await moon.createTask('Read the local workshop');
const page = task.page();
await page.goto(workshopURL);
await page.wait();
const snapshot = await page.snapshot();
if (!snapshot.elements.some(row => row.role === 'heading' && row.name === 'Moon local workshop')) {
  throw new Error('The expected workshop heading is missing.');
}
await task.close();
console.log(JSON.stringify({ taskId: task.id, heading: 'Moon local workshop' }));
