import { ActionContextKey } from "@comunica/core";

export const KeysPrototype = {
  joinEntriesSortInvert: new ActionContextKey<boolean>(
    "@comunica/actor-rdf-join-entries-sort-invert:invert",
  ),
};
