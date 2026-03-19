const { publishTimeLog, publishActivity } = require("../rabbitmq/publishers");

exports.createTimeLog = async (req, res, next) => {
  try {
    const taskId = req.params.id;
    const { timeSpent, dateStarted, description } = req.body;

    if (!taskId) {
      return res.status(400).json({ message: "Valid Task ID is required to log time" });
    }

    const data = {
      taskId: String(taskId),
      user: req.user.username || String(req.user.id),
      timeSpent,
      dateStarted: dateStarted || new Date(),
      description
    };

    await publishTimeLog(data);

    // 🐰 Publish Activity for timeline
    await publishActivity({
      taskId: String(taskId),
      user: req.user.username || String(req.user.id),
      action: "Time Logged",
      details: timeSpent
    });

    res.status(201).json({
      message: "TimeLog queued successfully"
    });

  } catch (err) {
    next(err);
  }
};
