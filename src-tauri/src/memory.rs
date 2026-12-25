//! Private memory of a process and everything it started.

use std::collections::HashSet;
use windows::Win32::{
    Foundation::CloseHandle,
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        ProcessStatus::{
            GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2,
        },
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};

#[derive(serde::Serialize, Clone, Copy)]
pub struct MemoryUsage {
    /// Private working set, the number Task Manager shows.
    pub bytes: u64,
    pub processes: usize,
}

pub fn process_tree_usage(root: u32) -> windows::core::Result<MemoryUsage> {
    let mut parents = Vec::new();
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
        while more {
            parents.push((entry.th32ProcessID, entry.th32ParentProcessID));
            more = Process32NextW(snapshot, &mut entry).is_ok();
        }
        CloseHandle(snapshot)?;
    }

    let mut tree = HashSet::from([root]);
    loop {
        let before = tree.len();
        for (pid, parent) in &parents {
            if tree.contains(parent) {
                tree.insert(*pid);
            }
        }
        if tree.len() == before {
            break;
        }
    }

    let mut usage = MemoryUsage {
        bytes: 0,
        processes: 0,
    };
    for pid in tree {
        // A process may exit between the snapshot and here.
        if let Some(bytes) = private_working_set(pid) {
            usage.bytes += bytes;
            usage.processes += 1;
        }
    }
    Ok(usage)
}

fn private_working_set(pid: u32) -> Option<u64> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut counters = PROCESS_MEMORY_COUNTERS_EX2::default();
        let result = GetProcessMemoryInfo(
            process,
            &mut counters as *mut _ as *mut PROCESS_MEMORY_COUNTERS,
            size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32,
        );
        let _ = CloseHandle(process);
        result.ok()?;
        Some(counters.PrivateWorkingSetSize as u64)
    }
}
