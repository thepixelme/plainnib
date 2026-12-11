import { readApiFile, type ApiFiles } from '../api/files.ts';
import { readDump, type PyDump } from './model.ts';

/** griffe's JSON for a Python package, read once per build. Throws an error naming the file when it can't be read. */
export function loadDump(apis: ApiFiles, file: string): PyDump {
  return apis.once('python', file, () => {
    const read = readApiFile('griffe', file, apis.files);
    return readDump(read.data, read.file, apis.warn);
  });
}
