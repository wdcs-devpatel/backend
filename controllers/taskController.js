const { Task, Project, User, Role, Permission } = require("../models");
const { Op } = require("sequelize");
const { publishActivity } = require("../rabbitmq/publishers");

/* =============================================================
   SEARCH TASKS
   ============================================================= */
exports.searchTasks = async (req, res, next) => {
  try {
    const q = req.query.q || "";
    const isAdmin = req.user.role === "Admin"; 

    const whereCondition = {
      title: { [Op.iLike]: `%${q}%` }
    };

    if (!isAdmin) {
      whereCondition[Op.or] = [
        { assigneeId: req.user.id },
        { "$Project.userId$": req.user.id }
      ];
    }

    const tasks = await Task.findAll({
      where: whereCondition,
      include: [
        {
          model: Project,
          attributes: ["userId", "name"]
        },
        {
          model: User,
          as: "assignee",
          attributes: ["id", "username", "firstName", "lastName"]
        }
      ],
      order: [["createdAt", "DESC"]],
    });

    res.json(tasks);
  } catch (err) {
    console.error("Search Error:", err);
    next(err);
  }
};

/* =============================================================
   CREATE TASK
   ============================================================= */
exports.createTask = async (req, res, next) => {
  try {
    const { projectId } = req.params;
    const isAdmin = req.user.role === "Admin"; 

    if (!projectId || isNaN(projectId)) {
      return res.status(400).json({ message: "Valid Project ID is required" });
    }

    const project = await Project.findByPk(projectId);

    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    if (!isAdmin && Number(project.userId) !== Number(req.user.id)) {
      const assigned = await Task.findOne({
        where: {
          projectId: projectId, 
          assigneeId: req.user.id 
        }
      });

      if (!assigned) {
        return res.status(403).json({ message: "Access denied: You are not part of this project" });
      }
    }

    // ✅ VALIDATE ASSIGNEE PERMISSION
    if (req.body.assigneeId) {
      const assignee = await User.findByPk(req.body.assigneeId, {
        include: { model: Role, include: { model: Permission } }
      });
      const assigneePerms = assignee?.Role?.Permissions?.map(p => p.name) || [];
      if (!assigneePerms.includes("assign_permissions")) {
        return res.status(400).json({ message: "Selected user cannot be assigned tasks" });
      }
    }

    const task = await Task.create({
      ...req.body,
      projectId: projectId, 
    });

    // 🐰 Publish Activity
    publishActivity({
      taskId: String(task.id),
      user: req.user.username || String(req.user.id),
      action: "TASK_CREATED",
      details: `Created task "${task.title}"`
    });

    res.status(201).json(task);
  } catch (err) {
    console.error("Create Task Error:", err);
    next(err);
  }
};

/* =============================================================
   GET TASKS FOR PROJECT
   ============================================================= */
exports.getTasksForProject = async (req, res, next) => {
  try {
    const { projectId } = req.params;

    if (!projectId || isNaN(projectId)) {
      return res.status(400).json({ message: "Invalid Project ID" });
    }

    const project = await Project.findByPk(projectId);
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const tasks = await Task.findAll({
      where: { projectId },
      include: [
        {
          model: User,
          as: "assignee",
          attributes: ["id", "username", "firstName", "lastName"]
        }
      ],
      order: [["createdAt", "DESC"]],
    });

    res.json(tasks);
  } catch (err) {
    console.error("Get Project Tasks Error:", err);
    next(err);
  }
};

/* =============================================================
   GET SINGLE TASK (NEWLY ADDED)
============================================================= */
exports.getTaskById = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!id || isNaN(id)) {
      return res.status(400).json({ message: "Invalid Task ID" });
    }

    const task = await Task.findByPk(id, {
      include: [
        {
          model: User,
          as: "assignee",
          attributes: ["id", "username", "firstName", "lastName"]
        },
        {
          model: Project,
          attributes: ["id", "name", "userId"]
        }
      ]
    });

    if (!task) {
      return res.status(404).json({ message: "Task not found" });
    }

    res.json(task);
  } catch (err) {
    console.error("Get Task Error:", err);
    next(err);
  }
};

/* =============================================================
   UPDATE TASK
   ============================================================= */
exports.updateTask = async (req, res, next) => {
  try {
    const { id } = req.params;
    const isAdmin = req.user.role === "Admin"; 

    if (!id || isNaN(id) || id === "NaN") {
      return res.status(400).json({ message: "Invalid Task ID provided" });
    }

    const task = await Task.findByPk(id, {
      include: [{ model: Project, attributes: ["userId"] }]
    });

    if (!task) return res.status(404).json({ message: "Task not found" });
    
    if (!isAdmin && 
        Number(task.assigneeId) !== Number(req.user.id) && 
        Number(task.Project?.userId) !== Number(req.user.id)) {
      return res.status(403).json({ message: "Unauthorized to update this task" });
    }

    // ✅ VALIDATE ASSIGNEE PERMISSION
    if (req.body.assigneeId) {
      const assignee = await User.findByPk(req.body.assigneeId, {
        include: { model: Role, include: { model: Permission } }
      });
      const assigneePerms = assignee?.Role?.Permissions?.map(p => p.name) || [];
      if (!assigneePerms.includes("assign_permissions")) {
        return res.status(400).json({ message: "Selected user cannot be assigned tasks" });
      }
    }

    // 🔍 Snapshot OLD values BEFORE update (so diff works correctly)
    const oldStatus = task.status;
    const oldPriority = task.priority;
    const oldTitle = task.title;
    const oldDescription = task.description;
    const oldAssigneeId = task.assigneeId;
    const oldComments = typeof task.comments === "string" ? JSON.parse(task.comments || "[]") : (task.comments || []);
    const oldSubtasks = typeof task.subtasks === "string" ? JSON.parse(task.subtasks || "[]") : (task.subtasks || []);

    await task.update(req.body);

    // 🐰 Smart diff-based Activity publishing
    const taskId = String(task.id);
    const userName = req.user.username || String(req.user.id);
    const changes = [];

    if (req.body.status && req.body.status !== oldStatus) {
      changes.push({ action: "Status Changed", details: `${oldStatus} → ${req.body.status}` });
    }
    if (req.body.priority && req.body.priority !== oldPriority) {
      changes.push({ action: "Priority Changed", details: `${oldPriority} → ${req.body.priority}` });
    }
    if (req.body.title && req.body.title !== oldTitle) {
      changes.push({ action: "Title Changed", details: `"${oldTitle}" → "${req.body.title}"` });
    }
    if (req.body.description !== undefined && req.body.description !== oldDescription) {
      changes.push({ action: "Description Updated", details: (req.body.description || "").substring(0, 80) || "(cleared)" });
    }
    if (req.body.assigneeId && String(req.body.assigneeId) !== String(oldAssigneeId)) {
      const newAssignee = await User.findByPk(req.body.assigneeId, { attributes: ["username"] });
      changes.push({ action: "Assignee Changed", details: newAssignee?.username || `User #${req.body.assigneeId}` });
    }
    if (req.body.comments) {
      try {
        const newC = typeof req.body.comments === "string" ? JSON.parse(req.body.comments || "[]") : (req.body.comments || []);
        if (newC.length > oldComments.length) changes.push({ action: "Comment Added", details: newC[newC.length - 1]?.text?.substring(0, 80) || "" });
        else if (newC.length < oldComments.length) changes.push({ action: "Comment Deleted", details: "" });
        else {
          for (let i = 0; i < newC.length; i++) {
            if ((newC[i]?.text || "") !== (oldComments[i]?.text || "")) { changes.push({ action: "Comment Edited", details: newC[i]?.text?.substring(0, 80) || "" }); break; }
          }
        }
      } catch (_) {}
    }
    if (req.body.subtasks) {
      try {
        const newS = typeof req.body.subtasks === "string" ? JSON.parse(req.body.subtasks || "[]") : (req.body.subtasks || []);
        if (newS.length > oldSubtasks.length) changes.push({ action: "Subtask Added", details: newS[newS.length - 1]?.title || "" });
        else if (newS.length < oldSubtasks.length) changes.push({ action: "Subtask Removed", details: "" });
        else {
          for (let i = 0; i < newS.length; i++) {
            if (newS[i]?.completed !== oldSubtasks[i]?.completed) { changes.push({ action: newS[i].completed ? "Subtask Completed" : "Subtask Reopened", details: newS[i]?.title || "" }); break; }
          }
        }
      } catch (_) {}
    }

    if (changes.length > 0) {
      for (const c of changes) publishActivity({ taskId, user: userName, action: c.action, details: c.details });
    } else {
      publishActivity({ taskId, user: userName, action: "Task Updated", details: "Configuration saved" });
    }

    res.json(task);
  } catch (err) {
    console.error("Update Task Error:", err);
    next(err);
  }
};

/* =============================================================
   UPDATE STATUS ONLY (For Kanban Drag & Drop)
   ============================================================= */
exports.updateTaskStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const isAdmin = req.user.role === "Admin"; 

    if (!id || isNaN(id)) {
      return res.status(400).json({ message: "Invalid Task ID" });
    }

    const task = await Task.findByPk(id, {
      include: [{ model: Project, attributes: ["userId"] }]
    });

    if (!task) return res.status(404).json({ message: "Task not found" });

    if (!isAdmin && 
        Number(task.assigneeId) !== Number(req.user.id) && 
        Number(task.Project?.userId) !== Number(req.user.id)) {
      return res.status(403).json({ message: "Unauthorized to change status" });
    }
    
    task.status = req.body.status;
    await task.save(); 

    // 🐰 Publish Activity
    publishActivity({
      taskId: String(task.id),
      user: req.user.username || String(req.user.id),
      action: "TASK_UPDATED",
      details: `Changed status to ${req.body.status}`
    });

    res.json(task);
  } catch (err) {
    console.error("Status Update Error:", err);
    next(err);
  }
};

/* =============================================================
   DELETE TASK
   ============================================================= */
exports.deleteTask = async (req, res, next) => {
  try {
    const { id } = req.params;
    const isAdmin = req.user.role === "Admin"; 

    if (!id || isNaN(id)) {
      return res.status(400).json({ message: "Invalid Task ID" });
    }

    const task = await Task.findByPk(id, {
      include: [{ model: Project, attributes: ["userId"] }]
    });

    if (!task) return res.status(404).json({ message: "Task not found" });

    if (!isAdmin && Number(task.Project?.userId) !== Number(req.user.id)) {
      return res.status(403).json({ message: "Only Admins or Project Owners can delete tasks" });
    }
    
    const taskIdString = String(task.id);
    const taskTitle = task.title || "Untitled";

    await task.destroy(); 

    // 🐰 Publish Activity
    publishActivity({
      taskId: taskIdString,
      user: req.user.username || String(req.user.id),
      action: "TASK_DELETED",
      details: `Deleted task "${taskTitle}"`
    });

    res.json({ message: "Task deleted successfully" });
  } catch (err) {
    console.error("Delete Task Error:", err);
    next(err);
  }
};