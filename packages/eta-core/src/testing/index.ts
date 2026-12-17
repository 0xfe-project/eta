/** Test-only entry: fakes and storage contracts. */
export {
  type FakeCompaction,
  fakeCompaction,
  type FakeCompactionOptions,
} from "./fake-compaction";
export {
  assistantMessage,
  type FakeModels,
  fakeModels,
  type FakeModelsOptions,
  type RecordedCall,
} from "./fake-provider";
export {
  storageContract,
  type StorageContractHandle,
  type StorageContractOptions,
  type StorageFactory,
} from "./storage-contract";
