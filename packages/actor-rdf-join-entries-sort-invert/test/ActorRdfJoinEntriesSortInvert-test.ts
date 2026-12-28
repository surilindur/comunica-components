import type { MediatorRdfJoinEntriesSort } from "@comunica/bus-rdf-join-entries-sort";
import { ActionContext, Bus } from "@comunica/core";
import type { IJoinEntryWithMetadata } from "@comunica/types";
import { KeysPrototype } from "@comunica/utils-prototype";
import "@comunica/utils-jest";
import { ActorRdfJoinEntriesSortInvert } from "../lib/ActorRdfJoinEntriesSortInvert";

describe("ActorRdfJoinEntriesSortInvert", () => {
  let mediatorJoinEntriesSortMock: jest.Mock;
  let actor: ActorRdfJoinEntriesSortInvert;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();

    mediatorJoinEntriesSortMock = jest.fn().mockResolvedValue({ entries: [] });
    actor = new ActorRdfJoinEntriesSortInvert({
      bus: new Bus({ name: "test-actor" }),
      mediatorJoinEntriesSort: <MediatorRdfJoinEntriesSort>(<unknown>{
        mediate: mediatorJoinEntriesSortMock,
      }),
      name: "test-actor",
    });
  });

  describe("test", () => {
    it("should pass when inversion is requested", async () => {
      await expect(
        actor.test({
          context: new ActionContext().set(KeysPrototype.joinEntriesSortInvert, true),
          entries: [],
        }),
      ).resolves.toPassTest({ accuracy: 1 });
    });

    it("should fail when inversion is not requested", async () => {
      await expect(
        actor.test({
          context: new ActionContext(),
          entries: [],
        }),
      ).resolves.toFailTest("Actor test-actor can only invert join order when requested");
    });

    it("should fail when inversion is explicitly disabled", async () => {
      await expect(
        actor.test({
          context: new ActionContext().set(KeysPrototype.joinEntriesSortInvert, false),
          entries: [],
        }),
      ).resolves.toFailTest("Actor test-actor can only invert join order when requested");
    });
  });

  describe("run", () => {
    it("should reverse the entries returned by the mediator", async () => {
      const entry1 = <IJoinEntryWithMetadata>(<unknown>{ id: "entry1" });
      const entry2 = <IJoinEntryWithMetadata>(<unknown>{ id: "entry2" });
      const entry3 = <IJoinEntryWithMetadata>(<unknown>{ id: "entry3" });
      mediatorJoinEntriesSortMock.mockResolvedValueOnce({ entries: [entry1, entry2, entry3] });

      const result = await actor.run({
        context: new ActionContext().set(KeysPrototype.joinEntriesSortInvert, true),
        entries: [entry1, entry2, entry3],
      });

      expect(result).toEqual({ entries: [entry3, entry2, entry1] });
      expect(mediatorJoinEntriesSortMock).toHaveBeenCalledTimes(1);
    });

    it("should pass the entries and a context without the invert key to the mediator", async () => {
      const entries = [<IJoinEntryWithMetadata>(<unknown>{ id: "entry1" })];
      mediatorJoinEntriesSortMock.mockResolvedValueOnce({ entries });

      await actor.run({
        context: new ActionContext().set(KeysPrototype.joinEntriesSortInvert, true),
        entries,
      });

      expect(mediatorJoinEntriesSortMock).toHaveBeenCalledWith({
        context: expect.any(ActionContext),
        entries,
      });
      const mediatedContext = mediatorJoinEntriesSortMock.mock.calls[0][0].context;
      expect(mediatedContext.get(KeysPrototype.joinEntriesSortInvert)).toBeUndefined();
    });

    it("should return an empty array when the mediator returns no entries", async () => {
      const result = await actor.run({
        context: new ActionContext().set(KeysPrototype.joinEntriesSortInvert, true),
        entries: [],
      });

      expect(result).toEqual({ entries: [] });
    });

    it("should forward mediator errors", async () => {
      mediatorJoinEntriesSortMock.mockRejectedValueOnce(new Error("mediator error"));

      await expect(
        actor.run({
          context: new ActionContext().set(KeysPrototype.joinEntriesSortInvert, true),
          entries: [],
        }),
      ).rejects.toThrow("mediator error");
    });
  });
});
