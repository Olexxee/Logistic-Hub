import { Router } from "express";
import { asyncWrapper } from "../../shared/http/async-wrapper.js";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../db/prisma.js";
import {
  hashOpaqueToken,
  verifyPassword,
} from "./auth.crypto.js";
import { createAuthMiddleware } from "./auth.middleware.js";
import { createAuthAccountService } from "./auth-account.service.js";
import { createAuthAccountController } from "./auth-account.controller.js";
import { validateEmail, validateEmailToken, validateRegister, validateResetPassword } from "./auth-account.validators.js";
import { createAuthSessionsService } from "./auth-sessions.service.js";
import { createWorkspaceResolver } from "./workspace-resolver.service.js";
import { createPersistentRateLimit } from "../../shared/http/rate-limit.middleware.js";
import {
  clearRefreshCookie as clearRefreshCookieResponse,
  getRefreshCookieConfig,
  setRefreshCookie as setRefreshCookieResponse,
} from "./auth-cookie.js";

const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
}).strict();
const refreshCookieConfig = getRefreshCookieConfig(env);
const REFRESH_COOKIE_NAME = refreshCookieConfig.cookieName;

function readRefreshCookie(req) {
  const header = req.headers.cookie ?? "";
  const pair = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${REFRESH_COOKIE_NAME}=`));
  return pair ? pair.slice(REFRESH_COOKIE_NAME.length + 1) : null;
}

function setRefreshCookie(res, token) {
  setRefreshCookieResponse(res, token, refreshCookieConfig);
}

function clearRefreshCookie(res) {
  clearRefreshCookieResponse(res, refreshCookieConfig);
}

function requireTrustedBrowserRequest(req, res, next) {
  const origins = env.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);
  const origin = req.get("origin");
  if (!origin || !origins.includes(origin) || req.get("x-auth-csrf") !== "1") {
    return res.status(403).json({
      success: false,
      error: { code: "CSRF_VALIDATION_FAILED", message: "The browser request could not be verified." },
    });
  }
  return next();
}

const DUMMY_PASSWORD_HASH = "scrypt$" + "0".repeat(32) + "$" + "0".repeat(128);

const genericValidationError = (res, issues) => res.status(400).json({
  success: false,
  error: {
    code: "VALIDATION_ERROR",
    message: "One or more fields are invalid.",
    details: issues.map(({ path, message }) => ({ path: path.join("."), message })),
  },
});

export function createAuthRouter({
  prismaClient = prisma,
  secret = env.JWT_ACCESS_SECRET,
  appBaseUrl = env.APP_BASE_URL,
} = {}) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  const { requireAuth } = createAuthMiddleware({ prismaClient, secret });
  const authRateLimit = createPersistentRateLimit({ prismaClient, namespace: "auth-write", limit: 10, windowMs: 15 * 60_000 });
  const refreshRateLimit = createPersistentRateLimit({ prismaClient, namespace: "auth-refresh", limit: 30, windowMs: 15 * 60_000 });
  const sessions = createAuthSessionsService({ prismaClient, secret });
  const workspaceResolver = createWorkspaceResolver({ prismaClient });
  const accountService = createAuthAccountService({ prismaClient, sessions, appBaseUrl });
  const accountController = createAuthAccountController(accountService);

  router.post("/register", authRateLimit, validateRegister, asyncWrapper(accountController.register));
  router.post("/verify-email", validateEmailToken, asyncWrapper(accountController.verifyEmail));
  router.post("/verify-email/resend", authRateLimit, validateEmail, asyncWrapper(accountController.resendVerification));

  router.post("/login", requireTrustedBrowserRequest, authRateLimit, async (req, res, next) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return genericValidationError(res, parsed.error.issues);

    if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
      return res.status(503).json({
        success: false,
        error: { code: "AUTH_NOT_CONFIGURED", message: "Authentication is not configured for this environment." },
      });
    }

    try {
      const user = await prismaClient.user.findUnique({ where: { email: parsed.data.email } });
      const passwordMatches = await verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
      if (!user || !passwordMatches) {
        return res.status(401).json({
          success: false,
          error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect." },
        });
      }
      if (user.status !== "ACTIVE" || !user.emailVerifiedAt) {
        return res.status(403).json({
          success: false,
          error: { code: "ACCOUNT_NOT_ACTIVE", message: "Verify your email before signing in." },
        });
      }
      const workspace = await workspaceResolver.resolve(user);
      const sessionTokens = await sessions.issue(user, { userAgent: req.get("user-agent"), ipHash: hashOpaqueToken(req.ip ?? req.socket?.remoteAddress ?? "unknown") });
      setRefreshCookie(res, sessionTokens.refreshToken);
      const { refreshToken: _refreshToken, refreshExpiresAt: _refreshExpiresAt, ...publicTokens } = sessionTokens;
      return res.status(200).json({
        success: true,
        data: {
          ...publicTokens,
          user: { id: user.id, fullName: user.fullName, email: user.email, role: user.role, workspace },
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/password/forgot", authRateLimit, validateEmail, asyncWrapper(accountController.requestPasswordReset));
  router.post("/password/reset", authRateLimit, validateResetPassword, asyncWrapper(accountController.resetPassword));

  router.post("/refresh", requireTrustedBrowserRequest, refreshRateLimit, async (req, res, next) => {
    try {
      const refreshToken = readRefreshCookie(req);
      const tokens = await sessions.refresh(refreshToken);
      const workspace = await workspaceResolver.resolve(tokens.user);
      setRefreshCookie(res, tokens.refreshToken);
      const { refreshToken: _refreshToken, refreshExpiresAt: _refreshExpiresAt, user, ...publicTokens } = tokens;
      return res.status(200).json({
        success: true,
        data: { ...publicTokens, user: { ...user, workspace } },
      });
    } catch (error) {
      if (["INVALID_REFRESH_TOKEN", "UNAUTHORIZED"].includes(error.code)) clearRefreshCookie(res);
      return next(error);
    }
  });

  router.post("/logout", requireTrustedBrowserRequest, requireAuth, async (req, res, next) => {
    try {
      await sessions.revokeSession({ sessionId: req.auth.sessionId, userId: req.user.id });
      clearRefreshCookie(res);
      return res.status(200).json({ success: true, data: { message: "Session revoked." } });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/logout-all", requireTrustedBrowserRequest, requireAuth, async (req, res, next) => {
    try {
      await sessions.revokeAllForUser(req.user.id);
      clearRefreshCookie(res);
      return res.status(200).json({ success: true, data: { message: "All sessions revoked." } });
    } catch (error) {
      return next(error);
    }
  });

  router.get("/me", requireAuth, async (req, res) => {
    const workspace = await workspaceResolver.resolve(req.user);
    return res.status(200).json({
      success: true,
      data: {
        id: req.user.id,
        fullName: req.user.fullName,
        email: req.user.email,
        role: req.user.role,
        workspace,
      },
    });
  });

  return router;
}

export const authRouter = createAuthRouter();
