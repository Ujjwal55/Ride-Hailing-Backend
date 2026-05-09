import { Router, Request, Response, NextFunction } from 'express';
import { validate } from '../../middleware/validate';
import { authRateLimit } from '../../middleware/ratelimit';
import { requireAuth } from '../../middleware/auth';
import { registerSchema, loginSchema, refreshSchema } from './schemas';
import * as authService from './service';

const router = Router();

router.post('/register', authRateLimit, validate(registerSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await authService.register(req.body);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/login', authRateLimit, validate(loginSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await authService.login(req.body.email, req.body.password);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', validate(refreshSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await authService.refresh(req.body.refreshToken);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth(), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawToken = req.body?.refreshToken;
    if (rawToken) await authService.logout(rawToken);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth(), (req: Request, res: Response) => {
  res.json({ user: req.user });
});

export default router;
