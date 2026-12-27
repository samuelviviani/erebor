//! `sysinfo` on iOS, where it doesn't build and there is nothing to read: the phone app
//! only controls other computers, no engine runs there. Same names, empty answers.

pub struct System;
pub struct ProcessRefreshKind;
pub struct Cpu;
pub struct Components;
pub struct Component;
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Pid(u32);
pub struct Process;

impl System {
    pub fn new() -> Self {
        Self
    }
    pub fn refresh_cpu(&mut self) {}
    pub fn refresh_cpu_usage(&mut self) {}
    pub fn refresh_memory(&mut self) {}
    pub fn refresh_processes(&mut self) {}
    pub fn refresh_processes_specifics(&mut self, _: ProcessRefreshKind) {}
    pub fn cpus(&self) -> &[Cpu] {
        &[]
    }
    pub fn global_cpu_info(&self) -> Cpu {
        Cpu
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
    pub fn process(&self, _: Pid) -> Option<&Process> {
        None
    }
    pub fn processes(&self) -> &std::collections::HashMap<Pid, Process> {
        static NONE: std::sync::OnceLock<std::collections::HashMap<Pid, Process>> =
            std::sync::OnceLock::new();
        NONE.get_or_init(Default::default)
    }
    pub fn uptime() -> u64 {
        0
    }
    pub fn host_name() -> Option<String> {
        None
    }
    pub fn name() -> Option<String> {
        None
    }
    pub fn os_version() -> Option<String> {
        None
    }
}

impl ProcessRefreshKind {
    pub fn new() -> Self {
        Self
    }
}

impl Cpu {
    pub fn brand(&self) -> &str {
        ""
    }
    pub fn cpu_usage(&self) -> f32 {
        0.0
    }
}

impl Components {
    pub fn new_with_refreshed_list() -> Self {
        Self
    }
    pub fn refresh(&mut self) {}
    pub fn iter(&self) -> std::slice::Iter<'_, Component> {
        [].iter()
    }
}

impl Component {
    pub fn label(&self) -> &str {
        ""
    }
    pub fn temperature(&self) -> f32 {
        0.0
    }
}

impl Pid {
    pub fn from_u32(pid: u32) -> Self {
        Self(pid)
    }
    pub fn as_u32(self) -> u32 {
        self.0
    }
}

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
