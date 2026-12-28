import { ActorRdfJoinEntriesSort } from "@comunica/bus-rdf-join-entries-sort";
import type {
  IActionRdfJoinEntriesSort,
  IActorRdfJoinEntriesSortArgs,
  IActorRdfJoinEntriesSortOutput,
  IActorRdfJoinEntriesSortTest,
  MediatorRdfJoinEntriesSort,
} from "@comunica/bus-rdf-join-entries-sort";
import type { TestResult } from "@comunica/core";
import { failTest, passTest } from "@comunica/core";
import { KeysPrototype } from "@comunica/utils-prototype";

/**
 * An actor that takes join entries as its input, sorts them using the bus,
 * and then returns the output in inverted order to maximise intermediate results.
 */
export class ActorRdfJoinEntriesSortInvert extends ActorRdfJoinEntriesSort {
  protected readonly mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;

  public constructor(args: IActorRdfJoinEntriesSortInvertArgs) {
    super(args);
    this.mediatorJoinEntriesSort = args.mediatorJoinEntriesSort;
  }

  public async test(
    action: IActionRdfJoinEntriesSort,
  ): Promise<TestResult<IActorRdfJoinEntriesSortTest>> {
    if (!action.context.get(KeysPrototype.joinEntriesSortInvert)) {
      return failTest(`Actor ${this.name} can only invert join order when requested`);
    }
    return passTest({ accuracy: 1 });
  }

  public async run(action: IActionRdfJoinEntriesSort): Promise<IActorRdfJoinEntriesSortOutput> {
    this.logDebug(action.context, `Inverting join order for ${action.entries.length} entries`);
    const entries = await this.mediatorJoinEntriesSort.mediate({
      context: action.context.delete(KeysPrototype.joinEntriesSortInvert),
      entries: action.entries,
    });
    return { entries: entries.entries.reverse() };
  }
}

export interface IActorRdfJoinEntriesSortInvertArgs extends IActorRdfJoinEntriesSortArgs {
  /**
   * A mediator over the RDF Join Entries Sort bus.
   */
  mediatorJoinEntriesSort: MediatorRdfJoinEntriesSort;
}
