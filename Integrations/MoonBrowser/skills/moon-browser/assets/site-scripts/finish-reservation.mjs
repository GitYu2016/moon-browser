const taskId = process.env.MOON_EXAMPLE_TASK_ID;
if (!taskId) throw new Error('Set MOON_EXAMPLE_TASK_ID to the taskId printed by prepare-reservation.mjs.');
const task = await moon.resumeTask(taskId);
const page = task.page();
const expected = 'Practice reservation: Moon Tester';
const containsReceipt = async () => JSON.stringify(await page.read()).includes(expected);
if (!(await containsReceipt())) {
  await page.getByRole('button', { name: 'Reserve practice seat' }).click();
}
await page.wait({ text: expected });
if (!(await containsReceipt())) throw new Error('The workshop page did not show the expected receipt.');
await task.close();
console.log(JSON.stringify({ taskId: task.id, receipt: expected }));
