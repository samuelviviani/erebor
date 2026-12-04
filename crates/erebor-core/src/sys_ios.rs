//! The bits of `sysinfo` the core uses, empty: `sysinfo` doesn't build for iOS, and the
//! phone app only runs the device controller, never the engine, so nothing here is read.
//! Same names and signatures as sysinfo 0.30, so call sites stay unchanged.

use std::collections::HashMap;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Pid(u32);

impl Pid {
    pub fn from_u32(p: u32) -> Self {
        Pid(p)
    }
    pub fn as_u32(self) -> u32 {
        self.0
    }
}

pub struct Process;

impl Process {
    pub fn name(&self) -> &str {
        ""
    }
    pub fn parent(&self) -> Option<Pid> {
        None
    }
    pub fn thread_kind(&self) -> Option<()> {
        None
    }
    pub fn kill(&self) -> bool {
        false
    }
}

pub struct Cpu;

impl Cpu {
    pub fn cpu_usage(&self) -> f32 {
        0.0
    }
    pub fn brand(&self) -> &str {
        ""
    }
}

#[derive(Clone, Copy)]
pub struct ProcessRefreshKind;

impl ProcessRefreshKind {
    pub fn new() -> Self {
        ProcessRefreshKind
    }
}

pub struct System {
    procs: HashMap<Pid, Process>,
}

impl System {
    pub fn new() -> Self {
        System {
            procs: HashMap::new(),
        }
    }
    pub fn refresh_cpu(&mut self) {}
    pub fn refresh_cpu_usage(&mut self) {}
    pub fn refresh_memory(&mut self) {}
    pub fn refresh_processes(&mut self) {}
    pub fn refresh_processes_specifics(&mut self, _: ProcessRefreshKind) {}
    pub fn cpus(&self) -> &[Cpu] {
        &[]
    }
    pub fn global_cpu_info(&self) -> &Cpu {
        &Cpu
    }
    pub fn physical_core_count(&self) -> Option<usize> {
        None
    }
    pub fn total_memory(&self) -> u64 {
        0
    }
    pub fn used_memory(&self) -> u64 {
        0
    }
    pub fn processes(&self) -> &HashMap<Pid, Process> {
        &self.procs
    }
    pub fn process(&self, pid: Pid) -> Option<&Process> {
        self.procs.get(&pid)
    }
    pub fn name() -> Option<String> {
        Some("iOS".into())
    }
    pub fn os_version() -> Option<String> {
        None
    }
    pub fn host_name() -> Option<String> {
        None
    }
    pub fn uptime() -> u64 {
        0
    }
}

pub struct Component;

impl Component {
    pub fn label(&self) -> &str {
        ""
    }
    pub fn temperature(&self) -> f32 {
        f32::NAN
    }
}

pub struct Components(Vec<Component>);

impl Components {
    pub fn new_with_refreshed_list() -> Self {
        Components(Vec::new())
    }
    pub fn refresh(&mut self) {}
    pub fn iter(&self) -> std::slice::Iter<'_, Component> {
        self.0.iter()
    }
}
