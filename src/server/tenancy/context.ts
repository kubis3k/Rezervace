import { AsyncLocalStorage } from "node:async_hooks";

export type TenantContext = {
  tenantId: string;
  tenantSlug: string;
};

export class MissingTenantContextError extends Error {
  constructor() {
    super("A tenant-scoped operation was attempted without tenant context.");
    this.name = "MissingTenantContextError";
  }
}

const tenantContextStorage = new AsyncLocalStorage<TenantContext>();

export function getTenantContext(): TenantContext | undefined {
  return tenantContextStorage.getStore();
}

export function requireTenantContext(): TenantContext {
  const context = getTenantContext();

  if (!context) {
    throw new MissingTenantContextError();
  }

  return context;
}

export function runWithTenantContext<T>(
  context: TenantContext,
  callback: () => T,
): T {
  return tenantContextStorage.run(context, callback);
}
