import { AsyncLocalStorage } from "node:async_hooks";

import { revalidateTag } from "next/cache";

type InvalidationStore = {
  tags: Set<string>;
};

type TagInvalidator = (tag: string) => void | Promise<void>;

const invalidationStorage = new AsyncLocalStorage<InvalidationStore>();
let invalidateTag: TagInvalidator = (tag) => revalidateTag(tag);

export function enqueueInvalidation(
  tenantId: string,
  barberId?: string,
): void {
  const store = invalidationStorage.getStore();

  if (!store) {
    console.debug(
      `Skipping availability invalidation outside request context: ${tenantId}`,
    );
    return;
  }

  store.tags.add(`availability:${tenantId}`);

  if (barberId) {
    store.tags.add(`availability:${tenantId}:${barberId}`);
  }
}

export async function flushInvalidations(): Promise<void> {
  const store = invalidationStorage.getStore();

  if (!store) {
    console.debug("Skipping availability invalidation flush outside request context.");
    return;
  }

  const tags = [...store.tags];
  store.tags.clear();

  for (const tag of tags) {
    try {
      await invalidateTag(tag);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("static generation store missing")
      ) {
        console.debug(
          `Skipping availability invalidation without a Next.js request: ${tag}`,
        );
        continue;
      }

      throw error;
    }
  }
}

export async function runWithInvalidationQueue<T>(
  callback: () => Promise<T>,
): Promise<T> {
  const parent = invalidationStorage.getStore();

  if (parent) {
    return callback();
  }

  return invalidationStorage.run({ tags: new Set<string>() }, callback);
}

export function discardInvalidations(): void {
  invalidationStorage.getStore()?.tags.clear();
}

export function setTagInvalidatorForTests(
  invalidator?: TagInvalidator,
): void {
  invalidateTag = invalidator ?? ((tag) => revalidateTag(tag));
}
