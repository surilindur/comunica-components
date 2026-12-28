import type { MediatorHashBindings } from "@comunica/bus-hash-bindings";
import type { MediatorRdfJoin } from "@comunica/bus-rdf-join";
import type { MediatorRdfJoinEntriesSort } from "@comunica/bus-rdf-join-entries-sort";
import { KeysRdfJoin } from "@comunica/context-entries-link-traversal";
import { ActionContext, Bus } from "@comunica/core";
import type { IQueryOperationResultBindings } from "@comunica/types";
import { BF, DF } from "@comunica/utils-jest";
import { MetadataValidationState } from "@comunica/utils-metadata";
import { KeysPrototype } from "@comunica/utils-prototype";
import type * as RDF from "@rdfjs/types";
import { ArrayIterator } from "asynciterator";
import { ActorRdfJoinInnerRestartBase } from "../lib/ActorRdfJoinInnerRestartBase";
import { BindingsStreamRestart } from "../lib/BindingsStreamRestart";

class TestActorRdfJoinInnerRestartBase extends ActorRdfJoinInnerRestartBase {
  public restartCallback: (() => Promise<void>) | null = null;

  public async registerRestartTriggers(
    _entries: unknown[],
    _bindingsStream: unknown,
    attemptJoinPlanRestart: () => Promise<void>,
  ): Promise<void> {
    this.restartCallback = attemptJoinPlanRestart;
  }

  protected logWarn(_context: unknown, _message: string, data?: () => unknown): void {
    if (data) {
      data();
    }
  }
}

describe("ActorRdfJoinInnerRestartBase", () => {
  let mediatorHashBindings: MediatorHashBindings;
  let mediatorJoin: MediatorRdfJoin;
  let mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
  let mediatorJoinEntriesSortMock: jest.Mock;
  let actor: TestActorRdfJoinInnerRestartBase;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.restoreAllMocks();

    mediatorHashBindings = <MediatorHashBindings>(<unknown>{
      mediate: jest.fn().mockResolvedValue({
        hashFunction: (bindings: RDF.Bindings, variables: Iterable<RDF.Variable>): number => {
          const keysArray = [...variables];
          const parts = keysArray
            .sort((a, b) => a.value.localeCompare(b.value))
            .map((v) => `${v.value}:${bindings.get(v)?.value}`);
          let hash = 0;
          for (const part of parts) {
            for (let i = 0; i < part.length; i++) {
              const codePoint = part.codePointAt(i) ?? 0;
              hash = (hash << 5) - hash + codePoint;
              hash &= hash;
            }
          }
          return hash;
        },
      }),
    });

    mediatorJoin = <MediatorRdfJoin>(<unknown>{
      mediate: jest.fn().mockResolvedValue(<IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      })),
    });

    mediatorJoinEntriesSortMock = jest.fn().mockResolvedValue({ entries: [] });
    mediatorJoinEntriesSort = <MediatorRdfJoinEntriesSort>(<unknown>{
      mediate: mediatorJoinEntriesSortMock,
    });

    actor = new TestActorRdfJoinInnerRestartBase({
      bus: new Bus({ name: "test-actor" }),
      mediatorHashBindings,
      mediatorJoin,
      mediatorJoinEntriesSort,
      mediatorJoinSelectivity: <any>{
        name: "mock-selectivity",
        bus: new Bus({ name: "mock-selectivity" }),
        publish: jest.fn(),
        mediateActor: jest.fn(),
        mediate: jest.fn().mockResolvedValue({ selectivity: 0.5 }),
      },
      name: "test-actor",
      restartLimit: 1,
    });
  });

  describe("constructor", () => {
    it("should use provided restartLimit value", () => {
      expect((<any>actor).restartLimit).toBe(1);
    });

    it("should default to unlimited restarts without a limit", () => {
      actor = new TestActorRdfJoinInnerRestartBase({
        bus: new Bus({ name: "test-actor" }),
        mediatorHashBindings,
        mediatorJoin,
        mediatorJoinEntriesSort,
        mediatorJoinSelectivity: <any>{
          name: "mock-selectivity",
          bus: new Bus({ name: "mock-selectivity" }),
          publish: jest.fn(),
          mediateActor: jest.fn(),
          mediate: jest.fn().mockResolvedValue({ selectivity: 0.5 }),
        },
        name: "test-actor",
        restartLimit: undefined,
      });
      expect((<any>actor).restartLimit).toBe(Number.POSITIVE_INFINITY);
    });
  });

  describe("test", () => {
    it("should pass when adaptive join is enabled and not wrapped", async () => {
      const mockOutput = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      });

      await expect(
        actor.test({
          context: new ActionContext(),
          type: "inner",
          entries: [
            { operation: { type: "source1" }, output: mockOutput },
            { operation: { type: "source2" }, output: mockOutput },
          ],
        }),
      ).resolves.toPassTest(
        expect.objectContaining({
          blockingItems: expect.any(Number),
          iterations: expect.any(Number),
          persistedItems: expect.any(Number),
          requestTime: expect.any(Number),
        }),
      );
    });

    it("should fail when adaptive join is disabled via skipAdaptiveJoin context", async () => {
      const context = new ActionContext().set(KeysRdfJoin.skipAdaptiveJoin, true);

      await expect(
        actor.test({
          context,
          type: "inner",
          entries: [],
        }),
      ).resolves.toFailTest("Actor test-actor cannot run due to adaptive join being disabled");
    });

    it("should fail when trying to wrap a non-topmost operation via keyWrapped context", async () => {
      const context = new ActionContext().set(ActorRdfJoinInnerRestartBase.keyWrapped, true);

      await expect(
        actor.test({
          context,
          type: "inner",
          entries: [],
        }),
      ).resolves.toFailTest("Actor test-actor can only wrap the topmost join operation");
    });
  });

  describe("getJoinCoefficients", () => {
    it("should return passTest with lowest possible coefficients", async () => {
      const sideData = {
        blockingItems: 1,
        iterations: 2,
        persistedItems: 3,
        requestTime: 4,
        metadatas: [],
      };

      const result = await (<any>actor).getJoinCoefficients(
        { context: new ActionContext(), type: "inner", entries: [] },
        sideData,
      );

      expect(result).toBeDefined();
    });
  });

  describe("sortJoinEntries", () => {
    it("should sort join entries and attach metadata", async () => {
      const source1Op = { type: "source1" };
      const source2Op = { type: "source2" };
      const mockOutput1 = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      });
      const mockOutput2 = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      });

      mediatorJoinEntriesSortMock.mockResolvedValueOnce({
        entries: [
          { operation: source1Op, output: mockOutput1, metadata: await mockOutput1.metadata() },
          { operation: source2Op, output: mockOutput2, metadata: await mockOutput2.metadata() },
        ],
      });

      const sortedEntries = await actor.sortJoinEntries(
        [
          { operation: source1Op, output: mockOutput1 },
          { operation: source2Op, output: mockOutput2 },
        ],
        new ActionContext(),
        false,
      );

      expect(sortedEntries).toHaveLength(2);
      expect(sortedEntries[0]).toEqual(
        expect.objectContaining({
          operation: source1Op,
          metadata: expect.any(Object),
        }),
      );
      expect(sortedEntries[1]).toEqual(
        expect.objectContaining({
          operation: source2Op,
          metadata: expect.any(Object),
        }),
      );
    });

    it("should request inverted sorting when invert is true", async () => {
      const mockOutput = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      });

      mediatorJoinEntriesSortMock.mockResolvedValueOnce({ entries: [] });

      await actor.sortJoinEntries(
        [{ operation: { type: "source1" }, output: mockOutput }],
        new ActionContext(),
        true,
      );

      const mediatedContext = mediatorJoinEntriesSortMock.mock.calls[0][0].context;
      expect(mediatedContext.get(KeysPrototype.joinEntriesSortInvert)).toBe(true);
    });

    it("should not request inverted sorting when invert is false", async () => {
      const mockOutput = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      });

      mediatorJoinEntriesSortMock.mockResolvedValueOnce({ entries: [] });

      await actor.sortJoinEntries(
        [{ operation: { type: "source1" }, output: mockOutput }],
        new ActionContext(),
        false,
      );

      const mediatedContext = mediatorJoinEntriesSortMock.mock.calls[0][0].context;
      expect(mediatedContext.get(KeysPrototype.joinEntriesSortInvert)).toBeUndefined();
    });

    it("should return empty array for empty entries", async () => {
      const sortedEntries = await actor.sortJoinEntries([], new ActionContext(), false);

      expect(sortedEntries).toEqual([]);
    });
  });

  describe("executeJoin", () => {
    it("should call mediatorJoin with cloned streams", async () => {
      const cloneMock1 = jest.fn();
      const cloneMock2 = jest.fn();
      const mockOutput1 = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: cloneMock1 },
        metadata: async () => ({}),
      });
      const mockOutput2 = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: cloneMock2 },
        metadata: async () => ({}),
      });

      await actor.executeJoin(
        {
          context: new ActionContext(),
          type: "inner",
          entries: [
            { operation: { type: "source1" }, output: mockOutput1 },
            { operation: { type: "source2" }, output: mockOutput2 },
          ],
        },
        new ActionContext(),
        false,
      );

      expect(mediatorJoin.mediate).toHaveBeenCalledTimes(1);
      expect(cloneMock1).toHaveBeenCalledTimes(1);
      expect(cloneMock2).toHaveBeenCalledTimes(1);
    });

    it("should request inverted join execution when invert is true", async () => {
      const mockOutput = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({}),
      });

      await actor.executeJoin(
        {
          context: new ActionContext(),
          type: "inner",
          entries: [{ operation: { type: "source1" }, output: mockOutput }],
        },
        new ActionContext(),
        true,
      );

      const mediatedContext = (mediatorJoin.mediate as jest.Mock).mock.calls[0][0].context;
      expect(mediatedContext.get(KeysPrototype.joinEntriesSortInvert)).toBe(true);
    });

    it("should not request inverted join execution when invert is false", async () => {
      const mockOutput = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({}),
      });

      await actor.executeJoin(
        {
          context: new ActionContext(),
          type: "inner",
          entries: [{ operation: { type: "source1" }, output: mockOutput }],
        },
        new ActionContext(),
        false,
      );

      const mediatedContext = (mediatorJoin.mediate as jest.Mock).mock.calls[0][0].context;
      expect(mediatedContext.get(KeysPrototype.joinEntriesSortInvert)).toBeUndefined();
    });
  });

  describe("getOutput", () => {
    it("should execute successfully", async () => {
      const mockOutput = <IQueryOperationResultBindings>(<unknown>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn(), clone: jest.fn() },
        metadata: async () => ({
          state: new MetadataValidationState(),
          cardinality: { value: 0, type: "inferred" },
          variables: [],
        }),
      });

      const result = await actor.getOutput({
        context: new ActionContext(),
        type: "inner",
        entries: [
          { operation: { type: "source1" }, output: mockOutput },
          { operation: { type: "source2" }, output: mockOutput },
        ],
      });

      expect(result.result.type).toBe("bindings");
      expect(mediatorHashBindings.mediate).toHaveBeenCalledTimes(1);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(1);
      expect(mediatorJoin.mediate).toHaveBeenCalledTimes(1);
    });

    it("should start inverted and restart with non-inverted order", async () => {
      const variable = DF.variable("var1");
      const joinOutputValues1: RDF.Bindings[] = [];
      const joinOutputValues2: RDF.Bindings[] = [];

      for (let i = 0; i < 20; i++) {
        joinOutputValues1.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 1 entry ${i}`) }),
        );
        joinOutputValues2.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 2 entry ${i}`) }),
        );
      }

      const mockJoinInputBindings1 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 50, type: "exact" },
          variables: [],
        }),
      };

      const mockJoinInputBindings2 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 100, type: "estimate" },
          variables: [],
        }),
      };

      const executeJoinSpy = jest
        .spyOn(actor, "executeJoin")
        .mockImplementation(async (_action, _context, invert) => {
          return {
            type: "bindings",
            bindingsStream: new ArrayIterator(invert ? joinOutputValues1 : joinOutputValues2),
            metadata: <any>"metadata",
          };
        });

      jest.spyOn(mediatorJoinEntriesSort, "mediate").mockImplementation(async (action) => {
        // Conditional inverse logic: only inverted requests reverse the order.
        return {
          entries: action.context.get(KeysPrototype.joinEntriesSortInvert)
            ? [...action.entries].reverse()
            : action.entries,
        };
      });

      const result = await actor.getOutput({
        context: new ActionContext(),
        type: "inner",
        entries: [
          { operation: { type: "mock1" }, output: mockJoinInputBindings1 },
          { operation: { type: "mock2" }, output: mockJoinInputBindings2 },
        ],
      });

      expect(result.result.bindingsStream).toBeInstanceOf(BindingsStreamRestart);

      // Initial sort and initial join execution must both request inversion.
      const sortCalls = (mediatorJoinEntriesSort.mediate as jest.Mock).mock.calls;
      expect(sortCalls).toHaveLength(1);
      expect(sortCalls[0][0].context.get(KeysPrototype.joinEntriesSortInvert)).toBe(true);
      expect(executeJoinSpy).toHaveBeenCalledTimes(1);
      expect(executeJoinSpy.mock.calls[0][2]).toBe(true);

      // Read first binding from the inverted initial stream.
      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[0]);

      // The non-inverted re-sort returns the opposite order, so a restart is triggered.
      if (actor.restartCallback) {
        await actor.restartCallback();
      }

      const restartSortCalls = (mediatorJoinEntriesSort.mediate as jest.Mock).mock.calls;
      expect(restartSortCalls).toHaveLength(2);
      expect(
        restartSortCalls[1][0].context.get(KeysPrototype.joinEntriesSortInvert),
      ).toBeUndefined();
      expect(executeJoinSpy).toHaveBeenCalledTimes(2);
      expect(executeJoinSpy.mock.calls[1][2]).toBe(false);

      // One item from the original source is buffered before the swap completes,
      // then the restarted (non-inverted) stream takes over.
      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[1]);

      await expect(result.result.bindingsStream.toArray()).resolves.toEqual(joinOutputValues2);
    });

    it("should restart bindings stream when join order changes", async () => {
      const variable = DF.variable("var1");
      const joinOutputValues1: RDF.Bindings[] = [];
      const joinOutputValues2: RDF.Bindings[] = [];

      for (let i = 0; i < 20; i++) {
        joinOutputValues1.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 1 entry ${i}`) }),
        );
        joinOutputValues2.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 2 entry ${i}`) }),
        );
      }

      const mockJoinInputBindings1 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 50, type: "exact" },
          variables: [],
        }),
      };

      const mockJoinInputBindings2 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 100, type: "estimate" },
          variables: [],
        }),
      };

      jest
        .spyOn(actor, "executeJoin")
        .mockResolvedValueOnce({
          type: "bindings",
          bindingsStream: new ArrayIterator(joinOutputValues1),
          metadata: <any>"metadata",
        })
        .mockResolvedValueOnce({
          type: "bindings",
          bindingsStream: new ArrayIterator(joinOutputValues2),
          metadata: <any>"metadata",
        });

      // Which order the mock returns, controlled per restart attempt below.
      // The initial (inverted) sort and the first restart sort return the same
      // order; only the second restart sort returns a different one.
      let returnReversed = true;
      jest.spyOn(mediatorJoinEntriesSort, "mediate").mockImplementation(async (action) => {
        return {
          entries: returnReversed ? [...action.entries].reverse() : action.entries,
        };
      });

      const result = await actor.getOutput({
        context: new ActionContext(),
        type: "inner",
        entries: [
          { operation: { type: "mock1" }, output: mockJoinInputBindings1 },
          { operation: { type: "mock2" }, output: mockJoinInputBindings2 },
        ],
      });

      expect(result.result.bindingsStream).toBeInstanceOf(BindingsStreamRestart);

      // Read first binding
      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[0]);
      expect(actor.executeJoin).toHaveBeenCalledTimes(1);
      expect((actor.executeJoin as jest.Mock).mock.calls[0][2]).toBe(true);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(1);

      // Trigger restart with unchanged order - should be skipped.
      // The re-sort is non-inverted, but returns the same (reversed) order
      // as the initial inverted sort.
      expect(
        (mediatorJoinEntriesSort.mediate as jest.Mock).mock.calls[0][0].context.get(
          KeysPrototype.joinEntriesSortInvert,
        ),
      ).toBe(true);
      if (actor.restartCallback) {
        await actor.restartCallback();
      }
      expect(
        (mediatorJoinEntriesSort.mediate as jest.Mock).mock.calls[1][0].context.get(
          KeysPrototype.joinEntriesSortInvert,
        ),
      ).toBeUndefined();

      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[1]);
      expect(actor.executeJoin).toHaveBeenCalledTimes(1);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(2);

      // Trigger restart with changed order - should restart.
      // Flip the mock so the non-inverted re-sort now returns a different
      // order than the initial inverted sort.
      returnReversed = false;
      if (actor.restartCallback) {
        await actor.restartCallback();
      }

      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[2]);
      expect(actor.executeJoin).toHaveBeenCalledTimes(2);
      expect((actor.executeJoin as jest.Mock).mock.calls[1][2]).toBe(false);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(3);
      // Restart re-sorts are non-inverted.
      expect(
        (mediatorJoinEntriesSort.mediate as jest.Mock).mock.calls[2][0].context.get(
          KeysPrototype.joinEntriesSortInvert,
        ),
      ).toBeUndefined();

      // Trigger another restart - should hit limit (restartLimit is 1)
      if (actor.restartCallback) {
        await actor.restartCallback();
      }
      expect(actor.executeJoin).toHaveBeenCalledTimes(2);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(3);

      // Read remainder
      await expect(result.result.bindingsStream.toArray()).resolves.toEqual(joinOutputValues2);
    });

    it("should ignore concurrent restart attempts while one is in flight", async () => {
      const variable = DF.variable("var1");
      const joinOutputValues1: RDF.Bindings[] = [];
      const joinOutputValues2: RDF.Bindings[] = [];

      for (let i = 0; i < 20; i++) {
        joinOutputValues1.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 1 entry ${i}`) }),
        );
        joinOutputValues2.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 2 entry ${i}`) }),
        );
      }

      const mockJoinInputBindings1 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 50, type: "exact" },
          variables: [],
        }),
      };

      const mockJoinInputBindings2 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 100, type: "estimate" },
          variables: [],
        }),
      };

      jest
        .spyOn(actor, "executeJoin")
        .mockResolvedValueOnce({
          type: "bindings",
          bindingsStream: new ArrayIterator(joinOutputValues1),
          metadata: <any>"metadata",
        })
        .mockResolvedValueOnce({
          type: "bindings",
          bindingsStream: new ArrayIterator(joinOutputValues2),
          metadata: <any>"metadata",
        });

      let useOriginalJoinOrder = true;
      jest.spyOn(mediatorJoinEntriesSort, "mediate").mockImplementation(async (action) => {
        useOriginalJoinOrder = !useOriginalJoinOrder;
        return {
          entries: useOriginalJoinOrder ? action.entries : action.entries.reverse(),
        };
      });

      const result = await actor.getOutput({
        context: new ActionContext(),
        type: "inner",
        entries: [
          { operation: { type: "mock1" }, output: mockJoinInputBindings1 },
          { operation: { type: "mock2" }, output: mockJoinInputBindings2 },
        ],
      });

      // Read first binding, then fire two restart attempts concurrently
      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[0]);

      // The first attempt flips the order; the second must be skipped while it is in flight
      await Promise.all([actor.restartCallback!(), actor.restartCallback!()]);

      expect(actor.executeJoin).toHaveBeenCalledTimes(2);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(2);

      // One item from the original source is buffered before the swap completes,
      // then the restarted stream takes over
      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[1]);

      // Read remainder from the restarted stream
      await expect(result.result.bindingsStream.toArray()).resolves.toEqual(joinOutputValues2);
    });

    it("should restart when the sorted join order changes length", async () => {
      const variable = DF.variable("var1");
      const joinOutputValues1: RDF.Bindings[] = [];
      const joinOutputValues2: RDF.Bindings[] = [];

      for (let i = 0; i < 20; i++) {
        joinOutputValues1.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 1 entry ${i}`) }),
        );
        joinOutputValues2.push(
          BF.fromRecord({ [variable.value]: DF.literal(`bindings 2 entry ${i}`) }),
        );
      }

      const mockJoinInputBindings1 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 50, type: "exact" },
          variables: [],
        }),
      };

      const mockJoinInputBindings2 = <IQueryOperationResultBindings>{
        type: "bindings",
        bindingsStream: <any>{ destroy: jest.fn() },
        metadata: jest.fn().mockResolvedValue({
          state: new MetadataValidationState(),
          cardinality: { value: 100, type: "estimate" },
          variables: [],
        }),
      };

      jest
        .spyOn(actor, "executeJoin")
        .mockResolvedValueOnce({
          type: "bindings",
          bindingsStream: new ArrayIterator(joinOutputValues1),
          metadata: <any>"metadata",
        })
        .mockResolvedValueOnce({
          type: "bindings",
          bindingsStream: new ArrayIterator(joinOutputValues2),
          metadata: <any>"metadata",
        });

      // Drop the first entry on re-sorting, so the orders differ in length
      let firstCall = true;
      jest.spyOn(mediatorJoinEntriesSort, "mediate").mockImplementation(async (action) => {
        if (firstCall) {
          firstCall = false;
          return { entries: action.entries };
        }
        return { entries: action.entries.slice(1) };
      });

      const result = await actor.getOutput({
        context: new ActionContext(),
        type: "inner",
        entries: [
          { operation: { type: "mock1" }, output: mockJoinInputBindings1 },
          { operation: { type: "mock2" }, output: mockJoinInputBindings2 },
        ],
      });

      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[0]);

      // Trigger restart with a shorter order - should restart without crashing
      if (actor.restartCallback) {
        await actor.restartCallback();
      }
      expect(actor.executeJoin).toHaveBeenCalledTimes(2);
      expect(mediatorJoinEntriesSort.mediate).toHaveBeenCalledTimes(2);

      // One item from the original source is buffered before the swap completes,
      // then the restarted stream takes over
      await expect(
        new Promise<RDF.Bindings>((resolve, reject) => {
          result.result.bindingsStream
            .once("data", (bindings) => resolve(bindings))
            .on("error", reject);
        }),
      ).resolves.toEqual(joinOutputValues1[1]);

      await expect(result.result.bindingsStream.toArray()).resolves.toEqual(joinOutputValues2);
    });
  });
});
