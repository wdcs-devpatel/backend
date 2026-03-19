const { getChannel } = require("./connection");

const ACTIVITY_QUEUE = "activityQueue";
const TIMELOG_QUEUE = "timeLogQueue";

const publishActivity = async (data) => {
  try {
    const channel = getChannel();
    await channel.assertQueue(ACTIVITY_QUEUE);
    channel.sendToQueue(
      ACTIVITY_QUEUE,
      Buffer.from(JSON.stringify(data))
    );
  } catch (error) {
    console.error("Failed to publish Activity:", error);
  }
};

const publishTimeLog = async (data) => {
  try {
    const channel = getChannel();
    await channel.assertQueue(TIMELOG_QUEUE);
    channel.sendToQueue(
      TIMELOG_QUEUE,
      Buffer.from(JSON.stringify(data))
    );
  } catch (error) {
    console.error("Failed to publish TimeLog:", error);
  }
};

module.exports = { publishActivity, publishTimeLog };
