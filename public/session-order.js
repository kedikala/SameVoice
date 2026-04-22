export function buildOrderedItemIds(itemsById) {
  const pendingItems = Array.from(itemsById.values()).filter((item) => item?.id);
  const orderedItemIds = [];
  const insertedItemIds = new Set();

  while (orderedItemIds.length < pendingItems.length) {
    let progressed = false;

    for (const item of pendingItems) {
      if (insertedItemIds.has(item.id)) {
        continue;
      }

      if (!item.previousItemId || insertedItemIds.has(item.previousItemId)) {
        insertedItemIds.add(item.id);
        orderedItemIds.push(item.id);
        progressed = true;
      }
    }

    if (progressed) {
      continue;
    }

    for (const item of pendingItems) {
      if (insertedItemIds.has(item.id)) {
        continue;
      }

      insertedItemIds.add(item.id);
      orderedItemIds.push(item.id);
    }
  }

  return orderedItemIds;
}

export function getReadyTranslationItemIds(orderedItemIds, itemsById) {
  const readyItemIds = [];

  for (const itemId of orderedItemIds) {
    const item = itemsById.get(itemId);
    if (!item?.final) {
      break;
    }

    if (!item.translationQueued) {
      readyItemIds.push(itemId);
    }
  }

  return readyItemIds;
}
