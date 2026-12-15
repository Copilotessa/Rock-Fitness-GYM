import { writeUser } from './zkDevice.js';
import { getPendingCommands, postCommandResult } from './cloudClient.js';
import { config } from './config.js';

// There is no remote-triggered fingerprint scan: the bridge only writes the
// user record (assigning the device_user_id slot) onto the device. Staff
// then scan the member's finger using the device's own menu; the bridge has
// no way to know when that later scan happens, and isn't supposed to wait
// for it.
async function runEnrollCommand(command) {
  const uid = Number(command.device_user_id);
  try {
    await writeUser(config.k50Host, config.k50Port, {
      uid,
      name: `Member ${command.member_id}`,
      userId: String(uid),
    });
    await postCommandResult(command.id, { status: 'done' });
  } catch (err) {
    await postCommandResult(command.id, { status: 'failed', errorMessage: err.message });
  }
}

export async function runCommandCycle() {
  let commands;
  try {
    commands = await getPendingCommands();
  } catch (err) {
    console.error('command loop: failed to fetch pending commands:', err.message);
    return;
  }
  for (const command of commands) {
    if (command.type === 'enroll') await runEnrollCommand(command);
  }
}

export function startCommandLoop() {
  runCommandCycle();
  return setInterval(runCommandCycle, config.commandPollMs);
}
