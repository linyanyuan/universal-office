#!/usr/bin/env node
/**
 * Zero-dependency Windows 7 SP1 PE/PE32+ Import Table Auditor.
 *
 * Parses DOS Header -> PE Signature -> COFF Header -> Optional Header (PE32 0x10b / PE32+ 0x20b)
 * -> Section Headers -> Import Directory Table (and Delay Import Table for info)
 * and flags Windows 8 / 8.1 / 10 / 11 exclusive APIs or DLLs that fail on Windows 7 SP1.
 *
 * Usage:
 *   node scripts/check-win7-pe-imports.mjs <path-to-exe-or-dll> [--expect-gui] [--strict] [--json]
 *
 * Exit codes:
 *   0 = Windows 7 SP1 compliant (or advisory-only without --strict)
 *   1 = Blocking Win8/Win10+ symbols/DLLs, SubsystemVersion > 6.1, --expect-gui violation, or advisory findings under --strict
 *   2 = Invalid arguments, missing file, or PE parse error
 */

import fs from 'node:fs';
import path from 'node:path';

const IMAGE_DOS_SIGNATURE = 0x5a4d; // 'MZ'
const IMAGE_NT_SIGNATURE = 0x00004550; // 'PE\0\0'
const PE32_MAGIC = 0x010b;
const PE32_PLUS_MAGIC = 0x020b;

const IMAGE_SUBSYSTEM_WINDOWS_GUI = 2;
const IMAGE_SUBSYSTEM_WINDOWS_CUI = 3;

const SUBSYSTEM_NAMES = {
  0: 'UNKNOWN',
  1: 'NATIVE',
  2: 'WINDOWS_GUI',
  3: 'WINDOWS_CUI',
  5: 'OS2_CUI',
  7: 'POSIX_CUI',
  9: 'WINDOWS_CE_GUI',
  10: 'EFI_APPLICATION',
  11: 'EFI_BOOT_SERVICE_DRIVER',
  12: 'EFI_RUNTIME_DRIVER',
  13: 'EFI_ROM',
  14: 'XBOX',
  16: 'WINDOWS_BOOT_APPLICATION',
};

function formatSubsystemType(subsystem) {
  const name = SUBSYSTEM_NAMES[subsystem] || 'UNKNOWN';
  return `${name} (${subsystem})`;
}

const MACHINE_NAMES = {
  0x014c: 'x86 (IMAGE_FILE_MACHINE_I386)',
  0x8664: 'x64 (IMAGE_FILE_MACHINE_AMD64)',
  0xaa64: 'ARM64 (IMAGE_FILE_MACHINE_ARM64)',
  0x01c4: 'ARMNT (IMAGE_FILE_MACHINE_ARMNT)',
};

/**
 * DLLs that do NOT exist on Windows 7 SP1 (even with KB2999226 / KB4474419)
 * and cause immediate loader failure if statically imported.
 */
const BLOCKING_DLLS = new Map([
  ['api-ms-win-core-synch-l1-2-0.dll', 'Win8+ (WaitOnAddress / WakeByAddress*)'],
  ['api-ms-win-core-synch-l1-2-1.dll', 'Win10+ (Synchronization API-Set)'],
  ['api-ms-win-core-path-l1-1-0.dll', 'Win8+ (PathCch* API-Set)'],
  ['api-ms-win-core-winrt-l1-1-0.dll', 'Win8+ (WinRT RoInitialize)'],
  ['api-ms-win-core-winrt-string-l1-1-0.dll', 'Win8+ (WinRT HSTRING)'],
  ['api-ms-win-shcore-scaling-l1-1-1.dll', 'Win8.1+ (Per-Monitor DPI Scaling)'],
  ['shcore.dll', 'Win8.1+ (Shell Scaling / DPI APIs)'],
  ['combase.dll', 'Win8+ (COM/WinRT Base)'],
  ['dcomp.dll', 'Win8+ (DirectComposition)'],
  ['twinapi.appcore.dll', 'Win8+ (AppContainer / UWP)'],
  ['icu.dll', 'Win10 1903+ (Combined ICU)'],
  ['icuuc.dll', 'Win10 1703+ (System ICU Common)'],
  ['icuin.dll', 'Win10 1703+ (System ICU i18n)'],
]);

/**
 * Exported symbols unavailable on Windows 7 SP1 that cause immediate
 * "Entry Point Not Found" errors if statically imported.
 */
const BLOCKING_FUNCTIONS = new Map([
  ['GetPackagesByPackageFamily', 'Win8+ (AppX Package API)'],
  ['GetCurrentPackageFullName', 'Win8+ (AppX Package API)'],
  ['GetCurrentPackageId', 'Win8+ (AppX Package API)'],
  ['SetProcessMitigationPolicy', 'Win8+ (Process Mitigation Policy)'],
  ['GetProcessMitigationPolicy', 'Win8+ (Process Mitigation Policy)'],
  ['GetSystemTimePreciseAsFileTime', 'Win8+ (High-resolution UTC clock)'],
  ['WaitOnAddress', 'Win8+ (Address-based futex wait)'],
  ['WakeByAddressSingle', 'Win8+ (Address-based futex wake)'],
  ['WakeByAddressAll', 'Win8+ (Address-based futex wake all)'],
  ['SetThreadDescription', 'Win10 1607+ (Thread naming)'],
  ['GetThreadDescription', 'Win10 1607+ (Thread naming)'],
  ['GetDpiForWindow', 'Win10 1607+ (Per-Monitor V2 DPI)'],
  ['GetDpiForSystem', 'Win10 1607+ (System DPI)'],
  ['AreDpiAwarenessContextsEqual', 'Win10 1607+ (DPI context compare)'],
  ['SetProcessDpiAwarenessContext', 'Win10 1703+ (Process DPI awareness)'],
  ['SetThreadDpiAwarenessContext', 'Win10 1607+ (Thread DPI awareness)'],
  ['GetThreadDpiAwarenessContext', 'Win10 1607+ (Thread DPI awareness)'],
  ['AdjustWindowRectExForDpi', 'Win10 1607+ (DPI-aware window rect)'],
  ['EnableNonClientDpiScaling', 'Win10 1607+ (Non-client DPI scaling)'],
  ['GetSystemMetricsForDpi', 'Win10 1607+ (DPI-aware system metrics)'],
  ['DiscardVirtualMemory', 'Win8.1+ (Virtual memory discard)'],
  ['OfferVirtualMemory', 'Win8.1+ (Virtual memory offer)'],
  ['ReclaimVirtualMemory', 'Win8.1+ (Virtual memory reclaim)'],
  ['PrefetchVirtualMemory', 'Win8+ (Virtual memory prefetch)'],
  ['VirtualAlloc2', 'Win10 1803+ (Extended virtual allocation)'],
  ['MapViewOfFile3', 'Win10 1803+ (Extended file mapping)'],
  ['ProcessPrng', 'Win8+ (bcryptprimitives.dll CSPRNG; breaks unthunked Rust std on Win7)'],
  ['GetTempPath2W', 'Win10 2022 / Win11+ (Temp path; breaks unthunked Rust std on Win7)'],
  ['GetTempPath2A', 'Win10 2022 / Win11+ (Temp path)'],
  ['CreateFile2', 'Win8+ (Extended CreateFile)'],
  ['CopyFile2', 'Win8+ (Extended CopyFile)'],
  ['SetProcessInformation', 'Win8+ (Process information)'],
  ['CreatePseudoConsole', 'Win10 1809+ (ConPTY)'],
  ['ResizePseudoConsole', 'Win10 1809+ (ConPTY)'],
  ['ClosePseudoConsole', 'Win10 1809+ (ConPTY)'],
  ['PathCchCanonicalizeEx', 'Win8+ (PathCch API)'],
  ['PathCchCombineEx', 'Win8+ (PathCch API)'],
  ['RoInitialize', 'Win8+ (WinRT runtime)'],
  ['RoUninitialize', 'Win8+ (WinRT runtime)'],
  ['RoGetActivationFactory', 'Win8+ (WinRT runtime)'],
  ['ResolveDelayLoadedAPI', 'Win8+ (Kernel32 delay-load helper)'],
]);

/**
 * Runtime / redistributable DLLs that exist on Win7 ONLY if UCRT (KB2999226)
 * or VC++ Redistributable is installed (advisory; avoid via +crt-static + VC-LTL).
 */
const ADVISORY_RUNTIME_DLLS = new Map([
  ['vcruntime140.dll', 'Requires VC++ 2015-2022 Redistributable on Win7 (prefer +crt-static)'],
  ['vcruntime140_1.dll', 'Requires VC++ 2019-2022 Redistributable on Win7 (prefer +crt-static)'],
  ['msvcp140.dll', 'Requires VC++ 2015-2022 Redistributable on Win7 (prefer +crt-static)'],
  ['ucrtbase.dll', 'Requires Universal CRT update (KB2999226) on Win7 unless VC-LTL is linked'],
]);

function printUsage() {
  console.error(
    [
      'Usage: node scripts/check-win7-pe-imports.mjs <file.exe|file.dll> [--expect-gui] [--strict] [--json]',
      '',
      'Options:',
      '  --expect-gui  Require PE Subsystem === 2 (WINDOWS_GUI); flag WINDOWS_CUI (3) or non-GUI as blocking (exit 1)',
      '  --strict      Treat advisory API-Set and dynamic CRT warnings as failures (exit 1)',
      '  --json        Output machine-readable JSON report to stdout',
      '  -h, --help    Show this help message',
    ].join('\n'),
  );
}

function readCString(buf, offset, maxLen = 512) {
  if (offset < 0 || offset >= buf.length) {
    return null;
  }
  const endLimit = Math.min(buf.length, offset + maxLen);
  let end = offset;
  while (end < endLimit && buf[end] !== 0) {
    end++;
  }
  if (end === endLimit && end < buf.length && buf[end] !== 0) {
    return null;
  }
  return buf.toString('ascii', offset, end);
}

function createRvaConverter(sections, sizeOfHeaders, fileLength) {
  return function rvaToOffset(rva) {
    if (rva === 0) return -1;
    if (rva < sizeOfHeaders && rva < fileLength) {
      return rva;
    }
    for (const sec of sections) {
      const span = Math.max(sec.virtualSize, sec.sizeOfRawData);
      if (rva >= sec.virtualAddress && rva < sec.virtualAddress + span) {
        const delta = rva - sec.virtualAddress;
        if (delta >= sec.sizeOfRawData) {
          return -1;
        }
        const fileOffset = sec.pointerToRawData + delta;
        if (fileOffset >= fileLength) {
          return -1;
        }
        return fileOffset;
      }
    }
    return -1;
  };
}

function parsePeFile(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 64) {
    throw new Error(`File too small (${buf.length} bytes) to be a valid PE image`);
  }

  const dosMagic = buf.readUInt16LE(0);
  if (dosMagic !== IMAGE_DOS_SIGNATURE) {
    throw new Error(`Invalid DOS header signature: 0x${dosMagic.toString(16)} (expected 0x5a4d 'MZ')`);
  }

  const peOffset = buf.readUInt32LE(0x3c);
  if (peOffset + 24 > buf.length) {
    throw new Error(`Invalid e_lfanew offset: 0x${peOffset.toString(16)}`);
  }

  const peSig = buf.readUInt32LE(peOffset);
  if (peSig !== IMAGE_NT_SIGNATURE) {
    throw new Error(`Invalid PE signature: 0x${peSig.toString(16)} (expected 0x00004550 'PE\\0\\0')`);
  }

  // COFF File Header (20 bytes)
  const coffOffset = peOffset + 4;
  const machine = buf.readUInt16LE(coffOffset);
  const numberOfSections = buf.readUInt16LE(coffOffset + 2);
  const sizeOfOptionalHeader = buf.readUInt16LE(coffOffset + 16);
  const characteristics = buf.readUInt16LE(coffOffset + 18);

  const optOffset = coffOffset + 20;
  if (sizeOfOptionalHeader < 96 || optOffset + sizeOfOptionalHeader > buf.length) {
    throw new Error(`Invalid Optional Header size: ${sizeOfOptionalHeader}`);
  }

  const magic = buf.readUInt16LE(optOffset);
  const isPe32Plus = magic === PE32_PLUS_MAGIC;
  if (magic !== PE32_MAGIC && !isPe32Plus) {
    throw new Error(`Unsupported Optional Header magic: 0x${magic.toString(16)} (expected 0x10b or 0x20b)`);
  }

  const minOptSize = isPe32Plus ? 112 : 96;
  if (sizeOfOptionalHeader < minOptSize) {
    throw new Error(`Truncated Optional Header (${sizeOfOptionalHeader} < ${minOptSize})`);
  }

  const imageBase = isPe32Plus
    ? buf.readBigUInt64LE(optOffset + 24)
    : BigInt(buf.readUInt32LE(optOffset + 28));
  const majorOsVersion = buf.readUInt16LE(optOffset + 40);
  const minorOsVersion = buf.readUInt16LE(optOffset + 42);
  const majorSubsystemVersion = buf.readUInt16LE(optOffset + 48);
  const minorSubsystemVersion = buf.readUInt16LE(optOffset + 50);
  const sizeOfHeaders = buf.readUInt32LE(optOffset + 60);
  const subsystem = buf.readUInt16LE(optOffset + 68);
  const numberOfRvaAndSizes = buf.readUInt32LE(optOffset + (isPe32Plus ? 108 : 92));
  const dataDirsOffset = optOffset + (isPe32Plus ? 112 : 96);

  const readDataDir = (index) => {
    if (index >= numberOfRvaAndSizes) {
      return { rva: 0, size: 0 };
    }
    const off = dataDirsOffset + index * 8;
    if (off + 8 > optOffset + sizeOfOptionalHeader) {
      return { rva: 0, size: 0 };
    }
    return {
      rva: buf.readUInt32LE(off),
      size: buf.readUInt32LE(off + 4),
    };
  };

  // Section Headers (40 bytes each)
  const sectionsOffset = optOffset + sizeOfOptionalHeader;
  if (sectionsOffset + numberOfSections * 40 > buf.length) {
    throw new Error('Section table extends beyond end of file');
  }

  const sections = [];
  for (let i = 0; i < numberOfSections; i++) {
    const off = sectionsOffset + i * 40;
    const rawName = buf.toString('ascii', off, off + 8).replace(/\0+$/, '');
    sections.push({
      name: rawName,
      virtualSize: buf.readUInt32LE(off + 8),
      virtualAddress: buf.readUInt32LE(off + 12),
      sizeOfRawData: buf.readUInt32LE(off + 16),
      pointerToRawData: buf.readUInt32LE(off + 20),
    });
  }

  const rvaToOffset = createRvaConverter(sections, sizeOfHeaders, buf.length);

  // Import Directory Table (Data Directory index 1)
  const importDir = readDataDir(1);
  const imports = [];
  if (importDir.rva !== 0) {
    const dirOffset = rvaToOffset(importDir.rva);
    if (dirOffset < 0) {
      throw new Error(`Unable to map Import Directory RVA 0x${importDir.rva.toString(16)} to file offset`);
    }

    const thunkStep = isPe32Plus ? 8 : 4;
    for (let cursor = dirOffset; cursor + 20 <= buf.length; cursor += 20) {
      const originalFirstThunk = buf.readUInt32LE(cursor);
      const timeDateStamp = buf.readUInt32LE(cursor + 4);
      const forwarderChain = buf.readUInt32LE(cursor + 8);
      const nameRva = buf.readUInt32LE(cursor + 12);
      const firstThunk = buf.readUInt32LE(cursor + 16);

      if (
        originalFirstThunk === 0 &&
        timeDateStamp === 0 &&
        forwarderChain === 0 &&
        nameRva === 0 &&
        firstThunk === 0
      ) {
        break;
      }

      const nameOffset = rvaToOffset(nameRva);
      const dllName = nameOffset >= 0 ? readCString(buf, nameOffset) : null;
      if (!dllName) {
        continue;
      }

      const functions = [];
      const ordinals = [];
      const thunkTableRva = originalFirstThunk !== 0 ? originalFirstThunk : firstThunk;
      const thunkOffset = rvaToOffset(thunkTableRva);
      if (thunkOffset >= 0) {
        for (let tOff = thunkOffset; tOff + thunkStep <= buf.length; tOff += thunkStep) {
          if (isPe32Plus) {
            const val = buf.readBigUInt64LE(tOff);
            if (val === 0n) break;
            if ((val & 0x8000000000000000n) !== 0n) {
              ordinals.push(Number(val & 0xffffn));
            } else {
              const hintNameRva = Number(val & 0x7fffffffn);
              const hnOff = rvaToOffset(hintNameRva);
              if (hnOff >= 0 && hnOff + 2 < buf.length) {
                const fnName = readCString(buf, hnOff + 2);
                if (fnName) functions.push(fnName);
              }
            }
          } else {
            const val = buf.readUInt32LE(tOff);
            if (val === 0) break;
            if ((val & 0x80000000) !== 0) {
              ordinals.push(val & 0xffff);
            } else {
              const hnOff = rvaToOffset(val);
              if (hnOff >= 0 && hnOff + 2 < buf.length) {
                const fnName = readCString(buf, hnOff + 2);
                if (fnName) functions.push(fnName);
              }
            }
          }
        }
      }

      imports.push({
        dll: dllName,
        functions,
        ordinals,
      });
    }
  }

  // Delay Import Directory Table (Data Directory index 13, informational)
  const delayDir = readDataDir(13);
  const delayImports = [];
  if (delayDir.rva !== 0) {
    const dOff = rvaToOffset(delayDir.rva);
    if (dOff >= 0) {
      for (let cursor = dOff; cursor + 32 <= buf.length; cursor += 32) {
        const grAttrs = buf.readUInt32LE(cursor);
        const rawNameAddr = buf.readUInt32LE(cursor + 4);
        if (rawNameAddr === 0) break;
        const usesRva = (grAttrs & 1) !== 0;
        const nameRva = usesRva ? rawNameAddr : Number(BigInt(rawNameAddr) - imageBase);
        const nameOffset = nameRva > 0 ? rvaToOffset(nameRva) : -1;
        const dllName = nameOffset >= 0 ? readCString(buf, nameOffset) : null;
        if (dllName) {
          delayImports.push(dllName);
        }
      }
    }
  }

  return {
    file: path.resolve(filePath),
    sizeBytes: buf.length,
    format: isPe32Plus ? 'PE32+' : 'PE32',
    machine: MACHINE_NAMES[machine] || `0x${machine.toString(16)}`,
    characteristics,
    osVersion: `${majorOsVersion}.${minorOsVersion}`,
    subsystem,
    subsystemVersion: `${majorSubsystemVersion}.${minorSubsystemVersion}`,
    majorSubsystemVersion,
    minorSubsystemVersion,
    sectionCount: sections.length,
    imports,
    delayImports,
  };
}

function auditWin7Compatibility(pe, { expectGui = false } = {}) {
  const blocking = [];
  const advisory = [];

  // Subsystem version check: Win7 is 6.1; the Windows 7 loader rejects images with SubsystemVersion > 6.1
  if (pe.majorSubsystemVersion > 6 || (pe.majorSubsystemVersion === 6 && pe.minorSubsystemVersion > 1)) {
    blocking.push({
      kind: 'subsystem-version',
      target: `${pe.subsystemVersion}`,
      reason: `PE SubsystemVersion is ${pe.subsystemVersion} (> 6.1); Windows 7 loader refuses to launch images with SubsystemVersion > 6.1 (set via linker /SUBSYSTEM or thunk-rs)`,
    });
  }

  // Optional GUI subsystem check: prevent release GUI binaries from popping up a CMD console window
  if (expectGui && pe.subsystem !== IMAGE_SUBSYSTEM_WINDOWS_GUI) {
    blocking.push({
      kind: 'subsystem-type',
      target: formatSubsystemType(pe.subsystem),
      reason:
        pe.subsystem === IMAGE_SUBSYSTEM_WINDOWS_CUI
          ? 'PE Subsystem is WINDOWS_CUI (3) (CONSOLE), expected WINDOWS_GUI (2); binary would flash a CMD window on launch'
          : `PE Subsystem is ${formatSubsystemType(pe.subsystem)}, expected WINDOWS_GUI (2)`,
    });
  }

  for (const imp of pe.imports) {
    const dllLower = imp.dll.toLowerCase();

    if (BLOCKING_DLLS.has(dllLower)) {
      blocking.push({
        kind: 'blocking-dll',
        dll: imp.dll,
        symbol: null,
        reason: BLOCKING_DLLS.get(dllLower),
      });
    } else if (ADVISORY_RUNTIME_DLLS.has(dllLower)) {
      advisory.push({
        kind: 'runtime-dll',
        dll: imp.dll,
        symbol: null,
        reason: ADVISORY_RUNTIME_DLLS.get(dllLower),
      });
    } else if (dllLower.startsWith('api-ms-win-') || dllLower.startsWith('ext-ms-win-')) {
      const isUcrt = dllLower.startsWith('api-ms-win-crt-');
      advisory.push({
        kind: 'api-set',
        dll: imp.dll,
        symbol: null,
        reason: isUcrt
          ? 'Universal CRT API-Set (requires KB2999226 on Win7 unless statically linked with VC-LTL)'
          : 'Windows API-Set DLL (verify availability on clean Windows 7 SP1 or link YY-Thunks)',
      });
    }

    for (const fn of imp.functions) {
      if (BLOCKING_FUNCTIONS.has(fn)) {
        blocking.push({
          kind: 'blocking-symbol',
          dll: imp.dll,
          symbol: fn,
          reason: BLOCKING_FUNCTIONS.get(fn),
        });
      }
    }
  }

  return { blocking, advisory };
}

function formatTextReport(pe, audit, { strict = false, expectGui = false } = {}) {
  const totalSymbols = pe.imports.reduce((acc, item) => acc + item.functions.length + item.ordinals.length, 0);
  const passed = audit.blocking.length === 0 && (!strict || audit.advisory.length === 0);
  const modeLabel = [strict ? 'STRICT' : 'DEFAULT', ...(expectGui ? ['EXPECT-GUI'] : [])].join(' + ');

  const lines = [
    '=== Windows 7 SP1 PE Import Table Audit ===',
    `File             : ${pe.file}`,
    `Format / Arch    : ${pe.format} | ${pe.machine}`,
    `Subsystem Type   : ${formatSubsystemType(pe.subsystem)}`,
    `Subsystem Ver    : ${pe.subsystemVersion} (OS Ver ${pe.osVersion})`,
    `Imports Summary  : ${pe.imports.length} DLLs, ${totalSymbols} imported symbols (${pe.delayImports.length} delay-load DLLs)`,
    `Mode             : ${modeLabel}`,
    `Status           : ${passed ? 'PASS (Win7 SP1 compliant)' : 'FAIL (Blocking Win7 / subsystem requirements detected)'}`,
  ];

  if (audit.blocking.length > 0) {
    lines.push('');
    lines.push(`[BLOCKING] Incompatible with Windows 7 SP1 / policy (${audit.blocking.length}):`);
    for (const item of audit.blocking) {
      const label = item.symbol ? `${item.dll}!${item.symbol}` : (item.dll || item.target);
      lines.push(`  - ${label}  —  ${item.reason}`);
    }
  }

  if (audit.advisory.length > 0) {
    lines.push('');
    lines.push(`[ADVISORY] API-Set / Runtime notes (${audit.advisory.length}):`);
    for (const item of audit.advisory) {
      const label = item.dll || item.target;
      lines.push(`  - ${label}  —  ${item.reason}`);
    }
  }

  if (audit.blocking.length === 0 && audit.advisory.length === 0) {
    lines.push('');
    lines.push('No blocking Win8/10+ symbols, subsystem violations, or advisory API-Set dependencies found.');
  }

  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  let strict = false;
  let expectGui = false;
  let jsonOutput = false;
  const files = [];

  for (const arg of args) {
    if (arg === '--strict') {
      strict = true;
    } else if (arg === '--expect-gui') {
      expectGui = true;
    } else if (arg === '--json') {
      jsonOutput = true;
    } else if (arg === '-h' || arg === '--help') {
      printUsage();
      process.exit(0);
    } else if (arg.startsWith('-')) {
      console.error(`Unknown option: ${arg}`);
      printUsage();
      process.exit(2);
    } else {
      files.push(arg);
    }
  }

  if (files.length !== 1) {
    console.error('Error: Please provide exactly one PE (.exe / .dll) file path.');
    printUsage();
    process.exit(2);
  }

  const targetFile = files[0];
  if (!fs.existsSync(targetFile)) {
    console.error(`Error: File not found: ${targetFile}`);
    process.exit(2);
  }

  let pe;
  try {
    pe = parsePeFile(targetFile);
  } catch (err) {
    console.error(`PE parse error for ${targetFile}: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  }

  const audit = auditWin7Compatibility(pe, { expectGui });
  const passed = audit.blocking.length === 0 && (!strict || audit.advisory.length === 0);

  if (jsonOutput) {
    const payload = {
      passed,
      strict,
      expectGui,
      file: pe.file,
      sizeBytes: pe.sizeBytes,
      format: pe.format,
      machine: pe.machine,
      osVersion: pe.osVersion,
      subsystem: pe.subsystem,
      subsystemType: formatSubsystemType(pe.subsystem),
      subsystemVersion: pe.subsystemVersion,
      dllCount: pe.imports.length,
      symbolCount: pe.imports.reduce((acc, i) => acc + i.functions.length + i.ordinals.length, 0),
      delayImportDlls: pe.delayImports,
      blockingCount: audit.blocking.length,
      advisoryCount: audit.advisory.length,
      blocking: audit.blocking,
      advisory: audit.advisory,
      importedDlls: pe.imports.map((i) => ({
        dll: i.dll,
        functionCount: i.functions.length,
        ordinalCount: i.ordinals.length,
      })),
    };
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(formatTextReport(pe, audit, { strict, expectGui }));
  }

  process.exit(passed ? 0 : 1);
}

main();
