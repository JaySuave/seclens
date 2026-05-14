let priorityPromise: Promise<void> | null = null;
let priorityResolve: (() => void) | null = null;

export function requestPriority(): void {
    if (!priorityPromise) {
        priorityPromise = new Promise((resolve) => {
            priorityResolve = resolve;
        });
    }
}

export function clearPriority(): void {
    if (priorityResolve) priorityResolve();
    priorityPromise = null;
    priorityResolve = null;
}

export async function waitForPriorityClear(): Promise<void> {
    if (priorityPromise) {
        await priorityPromise;
    }
}
