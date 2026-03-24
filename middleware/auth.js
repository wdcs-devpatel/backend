const jwt = require("jsonwebtoken");
const { CONFIG } = require("../config/db");
const { User, Role, Permission } = require("../models");

module.exports = async (req, res, next) => {
  try {
    /*
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const decoded = jwt.verify(token, CONFIG.JWT_SECRET || "c99b21841b7d3f36a1a44105845d2b37fb543c362a2427001f58506809d445f8");
        req.headers["x-user-id"] = decoded.id;
        req.headers["x-user-role"] = decoded.role || "user";
      } catch (err) {
        return res.status(403).json({ message: "Invalid or expired token" });
      }
    }
    */

    const headerUserId = req.headers["x-user-id"];
    const headerUserRole = req.headers["x-user-role"];

    console.log(`[Backend Auth] Method: ${req.method} URL: ${req.url}`);
    console.log(`[Backend Auth] x-user-id: ${headerUserId}, x-user-role: ${headerUserRole}`);

    // 🛡️ Defense in Depth: Validate Presence of Gateway Headers
    if (!headerUserId) {
      console.log(`[Backend Auth] ❌ Missing x-user-id header. returning 401`);
      return res.status(401).json({ message: "Access denied: Missing user context from gateway" });
    }



    // Fetch user with fresh permissions
    const user = await User.findByPk(headerUserId, {
      include: {  
        model: Role,
        include: {
          model: Permission,
          through: { attributes: [] }
        }
      }
    });

    if (!user) {
      return res.status(401).json({ message: "User not found" });
    }

    const permissions =
      user.Role?.Permissions?.map(p => p.name) || [];

    // 🔥 Attach everything to req.user
    req.user = {
      id: user.id,
      username: user.username,
      role: user.Role?.name,
      permissions
    };

    next();

  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};