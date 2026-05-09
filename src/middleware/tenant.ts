import { Request, Response, NextFunction } from 'express';

declare global {
  namespace Express {
    interface Request {
      tenantId?: string;
      regionId?: string;
    }
  }
}

export function tenantScope(req: Request, _res: Response, next: NextFunction): void {
  if (req.user) {
    req.tenantId = req.user.tenantId;
  }
  // region from header or default
  req.regionId = (req.headers['x-region'] as string) || process.env.DEFAULT_REGION_ID || 'ap-south-1';
  next();
}
