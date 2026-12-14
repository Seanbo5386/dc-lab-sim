import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within, act } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Hoisted mock setup - these are available to vi.mock factories
// ---------------------------------------------------------------------------

const {
  mockUpdateGPU,
  mockUpdateHCA,
  mockAddXIDError,
  mockUpdateNodeHealth,
  mockSetMIGMode,
  mockSetSlurmState,
  mockSetBugReportCollected,
  mockContextUpdateGPU,
  mockContextUpdateHCA,
  mockContextAddXIDError,
  mockInjectFault,
  mockInjectHCAFault,
  mockSimulateWorkload,
  mockActiveContext,
  mockMarkSandboxIntroSeen,
  mockAddToast,
  mockApplyRemediation,
  shared,
} = vi.hoisted(() => {
  // -- store mocks --
  const mockUpdateGPU = vi.fn();
  const mockUpdateHCA = vi.fn();
  const mockAddXIDError = vi.fn();
  const mockUpdateNodeHealth = vi.fn();
  const mockSetMIGMode = vi.fn();
  const mockSetSlurmState = vi.fn();
  const mockSetBugReportCollected = vi.fn();

  // -- scenario context mocks --
  const mockContextUpdateGPU = vi.fn();
  const mockContextUpdateHCA = vi.fn();
  const mockContextAddXIDError = vi.fn();
  const mockContextUpdateNodeHealth = vi.fn();
  const mockContextSetMIGMode = vi.fn();
  const mockContextSetSlurmState = vi.fn();

  // -- metrics simulator mocks --
  const mockInjectFault = vi.fn(
    (gpu: Record<string, unknown>, _faultType: string) => ({
      ...gpu,
      healthStatus: "Critical",
    }),
  );
  const mockSimulateWorkload = vi.fn(
    (gpus: Array<Record<string, unknown>>, _pattern: string) =>
      gpus.map((gpu) => ({
        ...gpu,
        utilization: 95,
      })),
  );
  const mockInjectHCAFault = vi.fn(
    (hca: { ports: Array<Record<string, unknown>> }, portIndex: number) => ({
      ...hca,
      ports: hca.ports.map((port, idx) =>
        idx === portIndex
          ? { ...port, physicalState: "Polling", state: "Down" }
          : port,
      ),
    }),
  );

  // -- faultToastStore mock fn --
  const mockAddToast = vi.fn();

  // -- remediationEngine mock fn --
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mockApplyRemediation = vi.fn((_gpu: any, _node: any, _action: any) => ({
    outcome: "fixed" as const,
    message: "GPU 0 nvlink fault resolved.",
    gpuUpdates: {
      nvlinks: [
        {
          linkId: 0,
          status: "Active",
          speed: 600,
          txErrors: 0,
          rxErrors: 0,
          replayErrors: 0,
        },
        {
          linkId: 1,
          status: "Active",
          speed: 600,
          txErrors: 0,
          rxErrors: 0,
          replayErrors: 0,
        },
      ],
      healthStatus: "OK",
    },
  }));

  // -- learningProgressStore mock fn --
  const mockMarkSandboxIntroSeen = vi.fn(() => {
    shared.sandboxIntroSeen = true;
  });

  // -- shared mutable state --
  const shared: {
    activeContextReturn: unknown;
    currentCluster: unknown;
    selectedNode: string | null;
    sandboxIntroSeen: boolean;
    activeScenario: { id: string } | null;
  } = {
    activeContextReturn: undefined,
    currentCluster: null, // will be set after createMockNode is defined
    selectedNode: "dgx-00",
    sandboxIntroSeen: false,
    activeScenario: null,
  };

  const mockActiveContext = {
    getCluster: vi.fn(() => shared.currentCluster),
    updateGPU: mockContextUpdateGPU,
    updateHCA: mockContextUpdateHCA,
    addXIDError: mockContextAddXIDError,
    updateNodeHealth: mockContextUpdateNodeHealth,
    setMIGMode: mockContextSetMIGMode,
    setSlurmState: mockContextSetSlurmState,
  };

  return {
    mockUpdateGPU,
    mockUpdateHCA,
    mockAddXIDError,
    mockUpdateNodeHealth,
    mockSetMIGMode,
    mockSetSlurmState,
    mockSetBugReportCollected,
    mockContextUpdateGPU,
    mockContextUpdateHCA,
    mockContextAddXIDError,
    mockContextUpdateNodeHealth,
    mockContextSetMIGMode,
    mockContextSetSlurmState,
    mockInjectFault,
    mockInjectHCAFault,
    mockSimulateWorkload,
    mockActiveContext,
    mockMarkSandboxIntroSeen,
    mockAddToast,
    mockApplyRemediation,
    shared,
  };
});

// ---------------------------------------------------------------------------
// vi.mock calls (hoisted above imports, reference hoisted variables)
// ---------------------------------------------------------------------------

vi.mock("@/store/simulationStore", () => ({
  useSimulationStore: Object.assign(
    vi.fn((selector?: (state: unknown) => unknown) => {
      const state = {
        cluster: shared.currentCluster,
        selectedNode: shared.selectedNode,
        activeScenario: shared.activeScenario,
        updateGPU: mockUpdateGPU,
        updateHCA: mockUpdateHCA,
        addXIDError: mockAddXIDError,
        updateNodeHealth: mockUpdateNodeHealth,
        setMIGMode: mockSetMIGMode,
        setSlurmState: mockSetSlurmState,
        setBugReportCollected: mockSetBugReportCollected,
      };
      return selector ? selector(state) : state;
    }),
    {
      getState: vi.fn(() => ({
        cluster: shared.currentCluster,
        selectedNode: shared.selectedNode,
        activeScenario: shared.activeScenario,
        updateGPU: mockUpdateGPU,
        updateHCA: mockUpdateHCA,
        addXIDError: mockAddXIDError,
        updateNodeHealth: mockUpdateNodeHealth,
        setMIGMode: mockSetMIGMode,
        setSlurmState: mockSetSlurmState,
        setBugReportCollected: mockSetBugReportCollected,
      })),
    },
  ),
}));

vi.mock("@/utils/remediationEngine", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  applyRemediation: (gpu: any, node: any, action: any) =>
    mockApplyRemediation(gpu, node, action),
}));

vi.mock("@/store/scenarioContext", () => ({
  scenarioContextManager: {
    getActiveContext: vi.fn(() => shared.activeContextReturn),
  },
}));

vi.mock("@/utils/metricsSimulator", () => ({
  MetricsSimulator: vi.fn().mockImplementation(() => ({
    injectFault: mockInjectFault,
    simulateWorkload: mockSimulateWorkload,
  })),
  injectHCAFault: mockInjectHCAFault,
}));

vi.mock("lucide-react", () => {
  const createIcon = (name: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Icon = (props: any) => (
      <svg data-testid={`icon-${name}`} {...props} />
    );
    Icon.displayName = name;
    return Icon;
  };
  return {
    AlertTriangle: createIcon("AlertTriangle"),
    Zap: createIcon("Zap"),
    Thermometer: createIcon("Thermometer"),
    Link2: createIcon("Link2"),
    Cpu: createIcon("Cpu"),
    RotateCcw: createIcon("RotateCcw"),
    Ban: createIcon("Ban"),
    Radio: createIcon("Radio"),
    Flame: createIcon("Flame"),
    AlertOctagon: createIcon("AlertOctagon"),
    Info: createIcon("Info"),
    ChevronDown: createIcon("ChevronDown"),
    ChevronUp: createIcon("ChevronUp"),
    X: createIcon("X"),
    Lightbulb: createIcon("Lightbulb"),
    TerminalSquare: createIcon("TerminalSquare"),
    Sparkles: createIcon("Sparkles"),
    Send: createIcon("Send"),
    Network: createIcon("Network"),
  };
});

vi.mock("@/store/learningProgressStore", () => ({
  useLearningProgressStore: vi.fn((selector?: (s: unknown) => unknown) => {
    const state = {
      sandboxIntroSeen: shared.sandboxIntroSeen,
      markSandboxIntroSeen: mockMarkSandboxIntroSeen,
    };
    return selector ? selector(state) : state;
  }),
}));

vi.mock("@/store/faultToastStore", () => ({
  useFaultToastStore: Object.assign(vi.fn(), {
    getState: vi.fn(() => ({
      toasts: [],
      addToast: mockAddToast,
      removeToast: vi.fn(),
    })),
  }),
}));

// ---------------------------------------------------------------------------
// Import the component under test (after mocks are set up)
// ---------------------------------------------------------------------------

import { FaultInjection } from "../FaultInjection";

// ---------------------------------------------------------------------------
// Mock data factory helpers
// ---------------------------------------------------------------------------

function createMockGPU(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    uuid: `GPU-${String(id).padStart(4, "0")}`,
    name: "NVIDIA A100-SXM4-80GB",
    type: "A100-80GB",
    pciAddress: `00000000:${(0x10 + id).toString(16).padStart(2, "0")}:00.0`,
    temperature: 45,
    powerDraw: 250,
    powerLimit: 400,
    memoryTotal: 81920,
    memoryUsed: 10240,
    utilization: 35,
    clocksSM: 1410,
    clocksMem: 1215,
    eccEnabled: true,
    eccErrors: {
      singleBit: 0,
      doubleBit: 0,
      aggregated: { singleBit: 0, doubleBit: 0 },
    },
    migMode: false,
    migInstances: [],
    nvlinks: [
      {
        linkId: 0,
        status: "Active",
        speed: 600,
        txErrors: 0,
        rxErrors: 0,
        replayErrors: 0,
      },
      {
        linkId: 1,
        status: "Active",
        speed: 600,
        txErrors: 0,
        rxErrors: 0,
        replayErrors: 0,
      },
    ],
    healthStatus: "OK",
    xidErrors: [],
    persistenceMode: true,
    ...overrides,
  };
}

function createMockHCA(id: number) {
  return {
    id,
    devicePath: `/sys/class/infiniband/mlx5_${id}`,
    caType: `mlx5_${id}`,
    model: "ConnectX-7",
    firmwareVersion: "28.39.1002",
    ports: [
      {
        portNumber: 1,
        state: "Active",
        physicalState: "LinkUp",
        rate: 400,
        lid: 100 + id,
        guid: `0x00155dfffe33445${id}`,
        linkLayer: "InfiniBand",
        errors: {
          symbolErrors: 0,
          linkDowned: 0,
          portRcvErrors: 0,
          portXmitDiscards: 0,
          portXmitWait: 0,
        },
      },
    ],
  };
}

function createMockNode(id: string, hostname: string, gpuCount: number = 2) {
  return {
    id,
    hostname,
    systemType: "DGX-A100",
    gpus: Array.from({ length: gpuCount }, (_, i) => createMockGPU(i)),
    dpus: [],
    hcas: [createMockHCA(0), createMockHCA(1)],
    bmc: {
      ipAddress: "10.0.0.1",
      macAddress: "00:00:00:00:00:01",
      firmwareVersion: "1.0.0",
      manufacturer: "NVIDIA",
      powerState: "On",
      sensors: [],
    },
    cpuModel: "AMD EPYC 7742",
    cpuCount: 128,
    ramTotal: 1024,
    ramUsed: 256,
    osVersion: "Ubuntu 22.04.3 LTS",
    kernelVersion: "5.15.0-91-generic",
    nvidiaDriverVersion: "535.129.03",
    cudaVersion: "12.2",
    healthStatus: "OK",
    slurmState: "idle",
  };
}

const mockNode0 = createMockNode("dgx-00", "dgx-00.local", 2);
const mockNode1 = createMockNode("dgx-01", "dgx-01.local", 4);

const mockCluster = {
  name: "Test Cluster",
  nodes: [mockNode0, mockNode1],
  fabricTopology: "FatTree",
  bcmHA: {
    enabled: true,
    primary: "bcm-01",
    secondary: "bcm-02",
    state: "Active",
  },
  slurmConfig: { controlMachine: "slurm-ctrl", partitions: ["dgx"] },
};

// Set the initial cluster value
shared.currentCluster = mockCluster;

// Basic faults are now staged via toggle buttons and applied on Submit.
// This helper selects a fault by its button label and clicks Submit.
function selectAndSubmit(label: string) {
  fireEvent.click(screen.getByText(label));
  fireEvent.click(
    screen.getByRole("button", { name: "Submit selected faults" }),
  );
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe("FaultInjection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shared.activeContextReturn = undefined;
    shared.currentCluster = mockCluster;
    shared.selectedNode = "dgx-00";
    shared.sandboxIntroSeen = false;
    shared.activeScenario = null;
    // Re-set mockActiveContext.getCluster default
    mockActiveContext.getCluster.mockReturnValue(mockCluster);
  });

  // =========================================================================
  // Rendering
  // =========================================================================

  describe("Rendering", () => {
    it("should render the fault injection panel with heading", () => {
      render(<FaultInjection />);
      expect(screen.getByText("Sandbox")).toBeInTheDocument();
    });

    it("should render the node dropdown with Sandbox label", () => {
      render(<FaultInjection />);
      expect(screen.getByLabelText("Sandbox target node")).toBeInTheDocument();
    });

    it("should render all basic fault injection buttons", () => {
      render(<FaultInjection />);

      expect(screen.getByText("XID Error")).toBeInTheDocument();
      expect(screen.getByText("ECC Error")).toBeInTheDocument();
      expect(screen.getByText("Thermal Issue")).toBeInTheDocument();
      expect(screen.getByText("NVLink Down")).toBeInTheDocument();
      expect(screen.getByText("Power Issue")).toBeInTheDocument();
      expect(screen.getByText("PCIe Error")).toBeInTheDocument();
      expect(screen.getByText("Clear All")).toBeInTheDocument();
    });

    it("should render fault type descriptions", () => {
      render(<FaultInjection />);

      expect(screen.getByText("Critical GPU fault")).toBeInTheDocument();
      expect(screen.getByText("Memory error")).toBeInTheDocument();
      expect(screen.getByText("High temperature")).toBeInTheDocument();
      expect(screen.getByText("Link degradation")).toBeInTheDocument();
      expect(screen.getByText("Power limit exceeded")).toBeInTheDocument();
      expect(screen.getByText("Bus communication fault")).toBeInTheDocument();
      expect(screen.getByText("Reset to healthy")).toBeInTheDocument();
    });

    it("should render complex training scenario buttons", () => {
      render(<FaultInjection />);

      expect(
        screen.getByText("Complex Training Scenarios"),
      ).toBeInTheDocument();
      expect(screen.getByText("GPU Hang")).toBeInTheDocument();
      expect(screen.getByText("Bus Reset")).toBeInTheDocument();
      expect(screen.getByText("Thermal Alert")).toBeInTheDocument();
      expect(screen.getByText("Severe ECC Error")).toBeInTheDocument();
    });

    it("should render complex scenario descriptions", () => {
      render(<FaultInjection />);

      expect(
        screen.getByText("XID 43 - GPU stopped responding"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("XID 79 - GPU fallen off bus"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/All GPUs overheat and throttle/),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Uncorrectable - GPU replacement needed/),
      ).toBeInTheDocument();
    });

    it("should render the diagnostic commands section with suggested commands", () => {
      render(<FaultInjection />);

      // Scope assertions to the Quick Reference <details> element so they would
      // fail if the QR command list were removed (even if the intro banner exists).
      const qr = within(screen.getByTestId("quick-reference"));
      expect(qr.getByText("Quick Reference")).toBeInTheDocument();
      expect(screen.getByText(/diagnostic commands/)).toBeInTheDocument();
      expect(qr.getByText(/nvidia-smi$/)).toBeInTheDocument();
      expect(qr.getByText("nvsm show health")).toBeInTheDocument();
      expect(qr.getByText("dcgmi diag -r 1")).toBeInTheDocument();
      expect(qr.getByText("dmesg | grep -i xid")).toBeInTheDocument();
      expect(qr.getByText("ipmitool sensor list")).toBeInTheDocument();
    });
  });

  // =========================================================================
  // Node Selection
  // =========================================================================

  describe("Node Selection", () => {
    it("should display the node dropdown with the first node selected by default", () => {
      render(<FaultInjection />);

      expect(screen.getByText("Node:")).toBeInTheDocument();
      const nodeSelect = screen.getByLabelText("Sandbox target node");
      expect((nodeSelect as HTMLSelectElement).value).toBe("dgx-00");
    });

    it("should list all cluster nodes as dropdown options", () => {
      render(<FaultInjection />);

      const nodeSelect = screen.getByLabelText("Sandbox target node");
      const options = nodeSelect.querySelectorAll("option");
      expect(options).toHaveLength(2);
      expect((options[0] as HTMLOptionElement).value).toBe("dgx-00");
      expect((options[1] as HTMLOptionElement).value).toBe("dgx-01");
    });

    it("should show node hostname in dropdown options", () => {
      render(<FaultInjection />);

      expect(screen.getByText("dgx-00.local")).toBeInTheDocument();
      expect(screen.getByText("dgx-01.local")).toBeInTheDocument();
    });
  });

  // =========================================================================
  // GPU Selection
  // =========================================================================

  describe("GPU Selection", () => {
    it("should render GPU label and dropdown", () => {
      render(<FaultInjection />);

      expect(screen.getByText("GPU:")).toBeInTheDocument();
      expect(screen.getByDisplayValue("GPU 0")).toBeInTheDocument();
    });

    it("should list GPUs for the selected node", () => {
      render(<FaultInjection />);

      // dgx-00 has 2 GPUs by default
      const gpuSelect = screen.getByDisplayValue("GPU 0");
      const options = gpuSelect.querySelectorAll("option");
      expect(options).toHaveLength(2);
    });

    it("should show GPU list for the sandbox-selected node", () => {
      // dgx-01 has 4 GPUs; select it via the sandbox node dropdown
      render(<FaultInjection />);

      const nodeSelect = screen.getByLabelText("Sandbox target node");
      fireEvent.change(nodeSelect, { target: { value: "dgx-01" } });

      const gpuSelect = screen.getByLabelText("Sandbox target GPU");
      const options = gpuSelect.querySelectorAll("option");
      expect(options).toHaveLength(4);
    });

    it("should update selected GPU when dropdown changes", () => {
      render(<FaultInjection />);

      const gpuSelect = screen.getByDisplayValue("GPU 0");
      fireEvent.change(gpuSelect, { target: { value: "1" } });
      expect((gpuSelect as HTMLSelectElement).value).toBe("1");
    });
  });

  // =========================================================================
  // Basic Fault Injection (via MetricsSimulator)
  // =========================================================================

  describe("Basic Fault Injection", () => {
    it("should call injectFault with 'xid' and updateGPU when XID Error selected and submitted", () => {
      render(<FaultInjection />);

      selectAndSubmit("XID Error");

      expect(mockInjectFault).toHaveBeenCalledTimes(1);
      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        "xid",
      );
      expect(mockUpdateGPU).toHaveBeenCalledTimes(1);
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({ healthStatus: "Critical" }),
      );
    });

    it("should call injectFault with 'ecc' when ECC Error selected and submitted", () => {
      render(<FaultInjection />);

      selectAndSubmit("ECC Error");

      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        "ecc",
      );
    });

    it("should call injectFault with 'thermal' when Thermal Issue selected and submitted", () => {
      render(<FaultInjection />);

      selectAndSubmit("Thermal Issue");

      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        "thermal",
      );
    });

    it("should call injectFault with 'nvlink' when NVLink Down selected and submitted", () => {
      render(<FaultInjection />);

      selectAndSubmit("NVLink Down");

      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        "nvlink",
      );
    });

    it("should call injectFault with 'power' when Power Issue selected and submitted", () => {
      render(<FaultInjection />);

      selectAndSubmit("Power Issue");

      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        "power",
      );
    });

    it("should call injectFault with 'pcie' when PCIe Error selected and submitted", () => {
      render(<FaultInjection />);

      selectAndSubmit("PCIe Error");

      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        "pcie",
      );
    });

    it("should inject fault to the selected GPU, not always GPU 0", () => {
      render(<FaultInjection />);

      // Select GPU 1
      const gpuSelect = screen.getByDisplayValue("GPU 0");
      fireEvent.change(gpuSelect, { target: { value: "1" } });

      selectAndSubmit("XID Error");

      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1 }),
        "xid",
      );
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        1,
        expect.anything(),
      );
    });

    it("does not inject until Submit is clicked", () => {
      render(<FaultInjection />);

      // Toggling a fault button only stages it; nothing is injected yet.
      fireEvent.click(screen.getByText("XID Error"));
      expect(mockInjectFault).not.toHaveBeenCalled();
      expect(mockUpdateGPU).not.toHaveBeenCalled();

      fireEvent.click(
        screen.getByRole("button", { name: "Submit selected faults" }),
      );
      expect(mockInjectFault).toHaveBeenCalledTimes(1);
      expect(mockUpdateGPU).toHaveBeenCalledTimes(1);
    });

    it("marks a toggled fault button as pressed", () => {
      render(<FaultInjection />);

      const xidButton = screen.getByText("XID Error").closest("button");
      expect(xidButton).toHaveAttribute("aria-pressed", "false");

      fireEvent.click(screen.getByText("XID Error"));
      expect(xidButton).toHaveAttribute("aria-pressed", "true");

      // Toggling again clears the selection.
      fireEvent.click(screen.getByText("XID Error"));
      expect(xidButton).toHaveAttribute("aria-pressed", "false");
    });

    it("applies multiple selected faults to the same GPU on a single Submit", () => {
      render(<FaultInjection />);

      // Stage two faults, then submit once.
      fireEvent.click(screen.getByText("XID Error"));
      fireEvent.click(screen.getByText("Thermal Issue"));
      fireEvent.click(
        screen.getByRole("button", { name: "Submit selected faults" }),
      );

      // Both fault types are injected (chained onto the same GPU)...
      expect(mockInjectFault).toHaveBeenCalledTimes(2);
      expect(mockInjectFault).toHaveBeenCalledWith(expect.anything(), "xid");
      expect(mockInjectFault).toHaveBeenCalledWith(
        expect.anything(),
        "thermal",
      );
      // ...and the GPU is updated exactly once with the accumulated result.
      expect(mockUpdateGPU).toHaveBeenCalledTimes(1);
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.anything(),
      );
    });

    it("fires a combined toast naming each fault when multiple are submitted", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("XID Error"));
      fireEvent.click(screen.getByText("ECC Error"));
      fireEvent.click(
        screen.getByRole("button", { name: "Submit selected faults" }),
      );

      expect(mockAddToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "2 Faults Injected" }),
      );
    });

    it("tags the fault toast with the affected node so its command can connect there", () => {
      render(<FaultInjection />);

      fireEvent.change(screen.getByLabelText("Sandbox target node"), {
        target: { value: "dgx-01" },
      });
      selectAndSubmit("XID Error");

      expect(mockAddToast).toHaveBeenCalledWith(
        expect.objectContaining({ targetNode: "dgx-01" }),
      );
    });

    it("Submit is disabled and does nothing when no fault is selected", () => {
      render(<FaultInjection />);

      const submit = screen.getByRole("button", {
        name: "Submit selected faults",
      });
      expect(submit).toBeDisabled();

      fireEvent.click(submit);
      expect(mockInjectFault).not.toHaveBeenCalled();
      expect(mockUpdateGPU).not.toHaveBeenCalled();
    });

    it("clears the staged selection after a successful Submit", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("XID Error"));
      const xidButton = screen.getByText("XID Error").closest("button");
      expect(xidButton).toHaveAttribute("aria-pressed", "true");

      fireEvent.click(
        screen.getByRole("button", { name: "Submit selected faults" }),
      );

      // Selection resets, so Submit is disabled again.
      expect(xidButton).toHaveAttribute("aria-pressed", "false");
      expect(
        screen.getByRole("button", { name: "Submit selected faults" }),
      ).toBeDisabled();
    });
  });

  // =========================================================================
  // IB Port Error Fault Injection (K2 — HCA-scoped, not GPU-scoped)
  // =========================================================================

  describe("IB Port Error Fault Injection (K2)", () => {
    it("renders the IB Port Error fault button", () => {
      render(<FaultInjection />);
      expect(screen.getByText("IB Port Error")).toBeInTheDocument();
    });

    it("ib-port-error fault type is selectable and calls updateHCA, not updateGPU", () => {
      render(<FaultInjection />);

      selectAndSubmit("IB Port Error");

      // The HCA injection function receives the selected node's first HCA
      // and targets its first port (index 0).
      expect(mockInjectHCAFault).toHaveBeenCalledTimes(1);
      expect(mockInjectHCAFault).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0, caType: "mlx5_0" }),
        0,
      );

      // The HCA mutator is called with (nodeId, hcaId, portNumber, updates)...
      expect(mockUpdateHCA).toHaveBeenCalledTimes(1);
      expect(mockUpdateHCA).toHaveBeenCalledWith(
        "dgx-00",
        0,
        1,
        expect.objectContaining({ physicalState: "Polling", state: "Down" }),
      );

      // ...and the GPU-scoped pipeline is NOT used.
      expect(mockInjectFault).not.toHaveBeenCalled();
      expect(mockUpdateGPU).not.toHaveBeenCalled();
    });

    it("fires a toast tagged with the affected node for ib-port-error", () => {
      render(<FaultInjection />);

      fireEvent.change(screen.getByLabelText("Sandbox target node"), {
        target: { value: "dgx-01" },
      });
      selectAndSubmit("IB Port Error");

      expect(mockUpdateHCA).toHaveBeenCalledWith(
        "dgx-01",
        0,
        1,
        expect.anything(),
      );
      expect(mockAddToast).toHaveBeenCalledWith(
        expect.objectContaining({ targetNode: "dgx-01" }),
      );
    });

    it("routes ib-port-error to the ScenarioContext mutator when a context is active", () => {
      shared.activeContextReturn = mockActiveContext;

      render(<FaultInjection />);
      selectAndSubmit("IB Port Error");

      expect(mockContextUpdateHCA).toHaveBeenCalledWith(
        "dgx-00",
        0,
        1,
        expect.objectContaining({ physicalState: "Polling" }),
      );
      expect(mockUpdateHCA).not.toHaveBeenCalled();
    });

    it("applies ib-port-error alongside GPU faults in a combined Submit", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("IB Port Error"));
      fireEvent.click(screen.getByText("XID Error"));
      fireEvent.click(
        screen.getByRole("button", { name: "Submit selected faults" }),
      );

      // The GPU fault goes through the GPU pipeline...
      expect(mockInjectFault).toHaveBeenCalledWith(expect.anything(), "xid");
      expect(mockUpdateGPU).toHaveBeenCalledTimes(1);
      // ...and the IB fault goes through the HCA pipeline.
      expect(mockInjectHCAFault).toHaveBeenCalledTimes(1);
      expect(mockUpdateHCA).toHaveBeenCalledTimes(1);
      expect(mockAddToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "2 Faults Injected" }),
      );
    });

    it("does nothing (no crash) when the selected node has no HCAs", () => {
      shared.currentCluster = {
        ...mockCluster,
        nodes: [
          { ...createMockNode("dgx-00", "dgx-00.local", 2), hcas: [] },
          mockNode1,
        ],
      };

      render(<FaultInjection />);
      selectAndSubmit("IB Port Error");

      expect(mockInjectHCAFault).not.toHaveBeenCalled();
      expect(mockUpdateHCA).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // Clear Faults
  // =========================================================================

  describe("Clear Faults", () => {
    it("should reset all GPUs on the selected node when Clear All clicked", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Clear All"));

      // dgx-00 has 2 GPUs, so updateGPU should be called for each
      expect(mockUpdateGPU).toHaveBeenCalledTimes(2);
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          xidErrors: [],
          healthStatus: "OK",
          temperature: 65,
          utilization: 5,
        }),
      );
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        1,
        expect.objectContaining({
          xidErrors: [],
          healthStatus: "OK",
          temperature: 65,
          utilization: 5,
        }),
      );
    });

    it("should also reset HCA port fault state (state/physicalState/errors) when Clear All clicked (bot review follow-up)", () => {
      // Clear All previously only reset GPUs -- an ib-port-error fault
      // (which sets an HCA port Down/Polling with nonzero error counters
      // via updateHCA, not updateGPU) survived Clear All, so ibstat/
      // ibporterrors kept showing the fault even though the toast claimed
      // everything was reset.
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Clear All"));

      // dgx-00 has 2 HCAs, each with 1 port, so updateHCA should be called
      // once per port.
      expect(mockUpdateHCA).toHaveBeenCalledTimes(2);
      expect(mockUpdateHCA).toHaveBeenCalledWith(
        "dgx-00",
        0,
        1,
        expect.objectContaining({
          state: "Active",
          physicalState: "LinkUp",
          errors: {
            symbolErrors: 0,
            linkDowned: 0,
            portRcvErrors: 0,
            portXmitDiscards: 0,
            portXmitWait: 0,
          },
        }),
      );
      expect(mockUpdateHCA).toHaveBeenCalledWith(
        "dgx-00",
        1,
        1,
        expect.objectContaining({ state: "Active", physicalState: "LinkUp" }),
      );
    });

    it("should reset ECC errors when Clear All is clicked", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Clear All"));

      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        expect.any(Number),
        expect.objectContaining({
          eccErrors: {
            singleBit: 0,
            doubleBit: 0,
            aggregated: { singleBit: 0, doubleBit: 0 },
          },
        }),
      );
    });

    it("should reset NVLink statuses to Active when Clear All is clicked", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Clear All"));

      const calls = mockUpdateGPU.mock.calls;
      const firstGPUUpdate = calls[0][2];
      expect(firstGPUUpdate.nvlinks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            status: "Active",
            txErrors: 0,
            rxErrors: 0,
          }),
        ]),
      );
    });
  });

  // =========================================================================
  // Complex Training Scenarios
  // =========================================================================

  describe("Complex Training Scenarios", () => {
    it("should inject GPU hang with XID 43 error", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("GPU Hang"));

      expect(mockAddXIDError).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          code: 43,
          description: "GPU has fallen off the bus",
          severity: "Critical",
        }),
      );
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          utilization: 0,
          healthStatus: "Critical",
        }),
      );
    });

    it("should inject bus reset with XID 79 error", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Bus Reset"));

      expect(mockAddXIDError).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          code: 79,
          description: "GPU has fallen off the bus",
          severity: "Critical",
        }),
      );
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({ healthStatus: "Critical" }),
      );
    });

    it("should inject thermal alert on ALL GPUs of the selected node", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Thermal Alert"));

      // dgx-00 has 2 GPUs; thermal alert affects all of them
      expect(mockUpdateGPU).toHaveBeenCalledTimes(2);

      for (const call of mockUpdateGPU.mock.calls) {
        expect(call[0]).toBe("dgx-00");
        const updates = call[2];
        expect(updates.activeFaultHeatWatts).toBeCloseTo(203.88, 2);
        expect(updates.healthStatus).toBe("Warning");
      }
    });

    it("should inject severe ECC error with XID 63", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Severe ECC Error"));

      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          eccErrors: expect.objectContaining({
            singleBit: 1500,
            doubleBit: 50,
          }),
          healthStatus: "Critical",
        }),
      );
      expect(mockAddXIDError).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          code: 63,
          description: expect.stringContaining("Uncorrectable ECC error"),
          severity: "Critical",
        }),
      );
    });
  });

  // =========================================================================
  // Workload Simulation
  // =========================================================================

  describe("Workload Simulation", () => {
    it("should render workload pattern dropdown and Apply Workload button", () => {
      render(<FaultInjection />);

      expect(screen.getByText("Simulate Workloads")).toBeInTheDocument();
      expect(
        screen.getByDisplayValue("Idle (5% utilization)"),
      ).toBeInTheDocument();
      expect(screen.getByText("Apply Workload")).toBeInTheDocument();
    });

    it("should render all workload pattern options", () => {
      render(<FaultInjection />);

      expect(screen.getByText("Idle (5% utilization)")).toBeInTheDocument();
      expect(
        screen.getByText("Inference (60% utilization)"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Training (95% utilization)"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Stress Test (100% utilization)"),
      ).toBeInTheDocument();
    });

    it("should call simulateWorkload with selected pattern when Apply Workload clicked", () => {
      render(<FaultInjection />);

      // Change pattern to training
      const workloadSelect = screen.getByDisplayValue("Idle (5% utilization)");
      fireEvent.change(workloadSelect, { target: { value: "training" } });

      fireEvent.click(screen.getByText("Apply Workload"));

      expect(mockSimulateWorkload).toHaveBeenCalledWith(
        expect.any(Array),
        "training",
      );
    });

    it("should call updateGPU only for the selected GPU after workload simulation", () => {
      render(<FaultInjection />);

      // Default sandbox GPU selection is GPU 0 (component defaults to index 0).
      fireEvent.click(screen.getByText("Apply Workload"));

      expect(mockUpdateGPU).toHaveBeenCalledTimes(1);
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.any(Object),
      );
    });

    it("should use idle pattern by default", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Apply Workload"));

      expect(mockSimulateWorkload).toHaveBeenCalledWith(
        expect.any(Array),
        "idle",
      );
    });
  });

  // =========================================================================
  // Scenario Context Routing
  // =========================================================================

  describe("Scenario Context Routing", () => {
    it("should route fault injection to global store when no active context", () => {
      shared.activeContextReturn = undefined;

      render(<FaultInjection />);
      selectAndSubmit("XID Error");

      expect(mockUpdateGPU).toHaveBeenCalled();
      expect(mockContextUpdateGPU).not.toHaveBeenCalled();
    });

    it("should route fault injection to ScenarioContext when active", () => {
      shared.activeContextReturn = mockActiveContext;

      render(<FaultInjection />);
      selectAndSubmit("XID Error");

      expect(mockContextUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({ healthStatus: "Critical" }),
      );
      // Global store should NOT be called
      expect(mockUpdateGPU).not.toHaveBeenCalled();
    });

    it("should route complex scenarios to ScenarioContext when active", () => {
      shared.activeContextReturn = mockActiveContext;

      render(<FaultInjection />);
      fireEvent.click(screen.getByText("GPU Hang"));

      expect(mockContextAddXIDError).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({ code: 43 }),
      );
      expect(mockContextUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({ utilization: 0, healthStatus: "Critical" }),
      );
    });

    it("should route Clear All to ScenarioContext when active", () => {
      shared.activeContextReturn = mockActiveContext;

      render(<FaultInjection />);
      fireEvent.click(screen.getByText("Clear All"));

      // Should have called context updateGPU for each GPU
      expect(mockContextUpdateGPU).toHaveBeenCalledTimes(2);
      expect(mockUpdateGPU).not.toHaveBeenCalled();
    });

    it("should route workload simulation to ScenarioContext when active", () => {
      shared.activeContextReturn = mockActiveContext;

      render(<FaultInjection />);
      fireEvent.click(screen.getByText("Apply Workload"));

      expect(mockContextUpdateGPU).toHaveBeenCalledTimes(1);
      expect(mockUpdateGPU).not.toHaveBeenCalled();
    });

    it("should read cluster from ScenarioContext when active context exists", () => {
      const scenarioCluster = {
        ...mockCluster,
        nodes: [createMockNode("scenario-node", "scenario-node.local", 1)],
      };
      mockActiveContext.getCluster.mockReturnValue(scenarioCluster);
      shared.activeContextReturn = mockActiveContext;

      render(<FaultInjection />);

      expect(screen.getByText("scenario-node.local")).toBeInTheDocument();
    });

    it("recomputes effectiveCluster when a scenario starts even if the global cluster ref is unchanged", () => {
      // No active context to begin with: the global cluster is shown.
      shared.activeContextReturn = undefined;
      shared.activeScenario = null;
      const { rerender } = render(<FaultInjection />);
      expect(screen.getByText("dgx-00.local")).toBeInTheDocument();

      // Scenario starts: the active context exposes a different cluster while
      // the global `cluster` reference stays the same. With activeScenario in
      // the memo deps, effectiveCluster must recompute and show the new node.
      const scenarioCluster = {
        ...mockCluster,
        nodes: [createMockNode("scenario-node", "scenario-node.local", 1)],
      };
      mockActiveContext.getCluster.mockReturnValue(scenarioCluster);
      shared.activeContextReturn = mockActiveContext;
      shared.activeScenario = { id: "s1" };

      act(() => {
        rerender(<FaultInjection />);
      });

      expect(screen.getByText("scenario-node.local")).toBeInTheDocument();
    });
  });

  // =========================================================================
  // Independent Node Selection
  // =========================================================================

  describe("Independent Node Selection", () => {
    it("injects on the node chosen in the Sandbox node dropdown, not the store node", () => {
      render(<FaultInjection />);

      // The Sandbox now has its own node dropdown (independent of the Dashboard).
      const nodeSelect = screen.getByLabelText("Sandbox target node");
      // Pick a node that is NOT the store's selectedNode ("dgx-00").
      const options = within(nodeSelect as HTMLSelectElement)
        .getAllByRole("option")
        .map((o) => (o as HTMLOptionElement).value);
      const otherNode = options.find((v) => v !== "dgx-00") ?? options[0];

      fireEvent.change(nodeSelect, { target: { value: otherNode } });
      selectAndSubmit("XID Error");

      expect(mockUpdateGPU).toHaveBeenCalledWith(
        otherNode,
        expect.any(Number),
        expect.anything(),
      );
    });
  });

  // =========================================================================
  // Edge Cases
  // =========================================================================

  describe("Edge Cases", () => {
    it("should handle empty nodes array without crashing", () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      shared.currentCluster = { ...mockCluster, nodes: [] } as any;

      // Should render without errors
      const { container } = render(<FaultInjection />);
      expect(container).toBeInTheDocument();

      // Should not crash when selecting + submitting a fault with no nodes
      selectAndSubmit("XID Error");
      expect(mockInjectFault).not.toHaveBeenCalled();
    });

    it("should render the 'Basic Fault Injection' section heading", () => {
      render(<FaultInjection />);
      expect(screen.getByText("Basic Fault Injection")).toBeInTheDocument();
    });

    it("should render advanced practice description text", () => {
      render(<FaultInjection />);
      expect(
        screen.getByText(/Realistic multi-symptom failure scenarios/),
      ).toBeInTheDocument();
    });

    it("should render section headings for all three areas", () => {
      render(<FaultInjection />);
      expect(screen.getByText("Basic Fault Injection")).toBeInTheDocument();
      expect(
        screen.getByText("Complex Training Scenarios"),
      ).toBeInTheDocument();
      expect(screen.getByText("Simulate Workloads")).toBeInTheDocument();
    });

    it("shows the first-run intro when sandboxIntroSeen is false and dismisses it", () => {
      shared.sandboxIntroSeen = false;
      render(<FaultInjection />);

      const intro = screen.getByTestId("sandbox-intro");
      expect(intro).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("sandbox-intro-dismiss"));
      expect(mockMarkSandboxIntroSeen).toHaveBeenCalled();
    });

    it("hides the first-run intro when sandboxIntroSeen is true", () => {
      shared.sandboxIntroSeen = true;
      render(<FaultInjection />);
      expect(screen.queryByTestId("sandbox-intro")).not.toBeInTheDocument();
    });

    it("lets the user collapse Quick Reference on first run without it reopening on re-render", () => {
      // First run → intro shown, Quick Reference defaults open.
      shared.sandboxIntroSeen = false;
      render(<FaultInjection />);
      const details = screen.getByTestId(
        "quick-reference",
      ) as HTMLDetailsElement;
      expect(details.open).toBe(true);

      // User collapses it (native <details> toggle).
      act(() => {
        details.open = false;
        fireEvent(details, new Event("toggle"));
      });
      expect(details.open).toBe(false);

      // Toggling a fault re-renders the component; the section must stay closed
      // (the bug was that a controlled `open` forced it back open).
      fireEvent.click(screen.getByText("XID Error"));
      expect(details.open).toBe(false);
    });

    it("clamps the GPU selection when the cluster rebuilds with fewer GPUs", async () => {
      shared.currentCluster = mockCluster; // dgx-01 has 4 GPUs
      const { rerender } = render(<FaultInjection />);

      // Target dgx-01 and pick GPU 3 (valid for a 4-GPU node).
      fireEvent.change(screen.getByLabelText("Sandbox target node"), {
        target: { value: "dgx-01" },
      });
      fireEvent.change(screen.getByLabelText("Sandbox target GPU"), {
        target: { value: "3" },
      });
      expect(
        (screen.getByLabelText("Sandbox target GPU") as HTMLSelectElement)
          .value,
      ).toBe("3");

      // Rebuild the cluster so dgx-01 now has only 2 GPUs (GPU 3 is gone).
      const rebuilt = {
        ...mockCluster,
        nodes: [
          createMockNode("dgx-00", "dgx-00.local", 2),
          createMockNode("dgx-01", "dgx-01.local", 2),
        ],
      };
      await act(async () => {
        shared.currentCluster = rebuilt;
        rerender(<FaultInjection />);
      });

      // The out-of-range GPU selection is clamped back to 0.
      expect(
        (screen.getByLabelText("Sandbox target GPU") as HTMLSelectElement)
          .value,
      ).toBe("0");
    });

    it("Quick Reference command click switches to terminal and pastes the command", () => {
      shared.sandboxIntroSeen = true; // hide intro so "Quick Reference" is unambiguous
      const onPaste = vi.fn();
      const onSwitch = vi.fn();
      render(
        <FaultInjection
          onPasteCommand={onPaste}
          onSwitchToTerminal={onSwitch}
        />,
      );

      // Open Quick Reference (it's a <details>); the summary toggles it.
      fireEvent.click(screen.getByText("Quick Reference"));
      fireEvent.click(screen.getByRole("button", { name: "Run nvidia-smi" }));

      expect(onSwitch).toHaveBeenCalled();
      // The command is paired with the Sandbox's selected node so the terminal
      // connects to the affected node before running it.
      expect(onPaste).toHaveBeenCalledWith("nvidia-smi", "dgx-00");
    });

    it("pastes the diagnostic command with the Sandbox-selected node, not the default", () => {
      const onPaste = vi.fn();
      const onSwitch = vi.fn();
      render(
        <FaultInjection
          onPasteCommand={onPaste}
          onSwitchToTerminal={onSwitch}
        />,
      );

      // Choose a non-default node in the Sandbox.
      fireEvent.change(screen.getByLabelText("Sandbox target node"), {
        target: { value: "dgx-01" },
      });

      // Inject + diagnose via the post-inject CTA.
      selectAndSubmit("XID Error");
      fireEvent.click(screen.getByTestId("diagnose-cta"));

      // The pasted command carries the affected node (dgx-01).
      expect(onPaste).toHaveBeenCalledWith(expect.any(String), "dgx-01");
    });

    it("shows a Diagnose-in-Terminal CTA after injecting a fault", () => {
      const onPaste = vi.fn();
      const onSwitch = vi.fn();
      render(
        <FaultInjection
          onPasteCommand={onPaste}
          onSwitchToTerminal={onSwitch}
        />,
      );

      expect(screen.queryByTestId("diagnose-cta")).not.toBeInTheDocument();
      selectAndSubmit("XID Error");

      fireEvent.click(screen.getByTestId("diagnose-cta"));
      expect(onSwitch).toHaveBeenCalled();
      expect(onPaste).toHaveBeenCalled();
    });

    it("Surprise me injects a hidden fault and Reveal shows what it was", () => {
      render(
        <FaultInjection
          onPasteCommand={vi.fn()}
          onSwitchToTerminal={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /surprise me/i }));

      // A fault was injected on the cluster.
      expect(mockUpdateGPU).toHaveBeenCalled();
      // The challenge prompt appears, fault name hidden until revealed.
      expect(screen.getByTestId("surprise-prompt")).toBeInTheDocument();
      expect(
        screen.queryByTestId("surprise-reveal-text"),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /reveal/i }));
      expect(screen.getByTestId("surprise-reveal-text")).toBeInTheDocument();
    });

    it("Surprise me fires a generic toast title that does not leak the fault type", () => {
      render(
        <FaultInjection
          onPasteCommand={vi.fn()}
          onSwitchToTerminal={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: /surprise me/i }));

      expect(mockAddToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Something's wrong with this node" }),
      );
    });

    it("guard effect: falls back to first node when selected node disappears after cluster rebuild", async () => {
      // Start with the full two-node cluster (dgx-00, dgx-01)
      shared.currentCluster = mockCluster;
      const { rerender } = render(<FaultInjection />);

      // Select the second node (dgx-01), which is NOT the first node
      const nodeSelect = screen.getByLabelText("Sandbox target node");
      fireEvent.change(nodeSelect, { target: { value: "dgx-01" } });
      expect((nodeSelect as HTMLSelectElement).value).toBe("dgx-01");

      // Simulate a system-type switch that rebuilds the cluster with only dgx-00
      // (dgx-01 is gone — the guard effect must detect this and reset selectedNode)
      const rebuiltCluster = {
        ...mockCluster,
        nodes: [createMockNode("dgx-00", "dgx-00.local", 2)],
      };

      await act(async () => {
        shared.currentCluster = rebuiltCluster;
        // Rerender so useSimulationStore returns the new cluster value,
        // triggering useMemo(effectiveCluster) change and then the guard useEffect
        rerender(<FaultInjection />);
      });

      // The guard effect must have reset selectedNode to "dgx-00".
      // Verify via fault injection: submitting an XID fault must target dgx-00,
      // NOT the stale dgx-01 (which no longer exists in the cluster).
      selectAndSubmit("XID Error");
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        expect.any(Number),
        expect.anything(),
      );
      // Without the guard effect, handleInjectFault would find no node for "dgx-01"
      // and return early without calling updateGPU at all.
      expect(mockUpdateGPU).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // Sandbox Subtitle
  // =========================================================================

  describe("Sandbox Subtitle", () => {
    it("shows the Sandbox subtitle clarifying it is unscored free practice", () => {
      shared.sandboxIntroSeen = true; // hide intro to isolate the subtitle
      render(<FaultInjection />);
      expect(screen.getByTestId("sandbox-subtitle")).toHaveTextContent(
        /no scoring/i,
      );
    });
  });

  // =========================================================================
  // Remediation physical actions
  // =========================================================================

  describe("remediation physical actions", () => {
    beforeEach(() => {
      // Reset the mockApplyRemediation to the default "fixed" nvlink response
      mockApplyRemediation.mockReturnValue({
        outcome: "fixed" as const,
        message: "GPU 0 nvlink fault resolved.",
        gpuUpdates: {
          nvlinks: [
            {
              linkId: 0,
              status: "Active",
              speed: 600,
              txErrors: 0,
              rxErrors: 0,
              replayErrors: 0,
            },
            {
              linkId: 1,
              status: "Active",
              speed: 600,
              txErrors: 0,
              rxErrors: 0,
              replayErrors: 0,
            },
          ],
          healthStatus: "OK",
        },
      });
    });

    it("Reseat NVLink bridge dispatches reseat-nvlink to the engine and applies its updates", () => {
      // applyRemediation is mocked here; this asserts dispatch + passthrough only. Real engine resolution is covered by remediationEngine.test.ts and the e2e suite.
      // Arrange: GPU 0 on dgx-00 has a downed NVLink (used by applyRemediation to classify)
      const nodeWithDownLink = {
        ...mockNode0,
        gpus: [
          createMockGPU(0, {
            nvlinks: [
              {
                linkId: 0,
                status: "Down",
                speed: 0,
                txErrors: 5,
                rxErrors: 3,
                replayErrors: 0,
              },
              {
                linkId: 1,
                status: "Active",
                speed: 600,
                txErrors: 0,
                rxErrors: 0,
                replayErrors: 0,
              },
            ],
            healthStatus: "Warning",
          }),
          createMockGPU(1),
        ],
      };
      shared.currentCluster = {
        ...mockCluster,
        nodes: [nodeWithDownLink, mockNode1],
      };

      render(<FaultInjection />);

      // Click "Reseat NVLink bridge" button
      fireEvent.click(
        screen.getByRole("button", { name: "Reseat NVLink bridge" }),
      );

      // applyRemediation was called with the GPU, node, and action
      expect(mockApplyRemediation).toHaveBeenCalledWith(
        expect.objectContaining({ id: 0 }),
        expect.objectContaining({ id: "dgx-00" }),
        "reseat-nvlink",
      );

      // Since outcome is "fixed", updateGPU should be called with NVLinks Active + healthStatus OK
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        0,
        expect.objectContaining({
          nvlinks: expect.arrayContaining([
            expect.objectContaining({ status: "Active" }),
          ]),
          healthStatus: "OK",
        }),
      );
    });

    it("Mark for RMA is disabled until a bug report exists and the node is drained", () => {
      // Arrange: node has bugReportCollected: false and slurmState "idle" (not alloc)
      // nodeDrained = slurmState !== "alloc" → true; bugReportCollected = false → rmaReady = false
      const nodeNotReady = {
        ...mockNode0,
        bugReportCollected: false,
        slurmState: "idle",
      };
      shared.currentCluster = {
        ...mockCluster,
        nodes: [nodeNotReady, mockNode1],
      };

      const { rerender } = render(<FaultInjection />);

      // Button should be disabled when bugReportCollected is false
      const rmaButton = screen.getByRole("button", { name: "Mark for RMA" });
      expect(rmaButton).toBeDisabled();

      // Now update: bugReportCollected true + node drained
      const nodeReady = {
        ...mockNode0,
        bugReportCollected: true,
        slurmState: "drain",
      };
      shared.currentCluster = { ...mockCluster, nodes: [nodeReady, mockNode1] };

      act(() => {
        rerender(<FaultInjection />);
      });

      expect(
        screen.getByRole("button", { name: "Mark for RMA" }),
      ).not.toBeDisabled();
    });

    it("shows 'RMA pending' when the selected GPU has rmaStatus pending", () => {
      // Arrange: GPU 0 has rmaStatus "pending"
      const nodeWithRMA = {
        ...mockNode0,
        gpus: [createMockGPU(0, { rmaStatus: "pending" }), createMockGPU(1)],
      };
      shared.currentCluster = {
        ...mockCluster,
        nodes: [nodeWithRMA, mockNode1],
      };

      render(<FaultInjection />);

      expect(screen.getByTestId("gpu-status")).toHaveTextContent(/RMA pending/);
    });

    it("a remediation command pastes ssh-aware to the affected node", () => {
      const onPasteCommand = vi.fn();
      const onSwitchToTerminal = vi.fn();
      shared.sandboxIntroSeen = true;

      render(
        <FaultInjection
          onPasteCommand={onPasteCommand}
          onSwitchToTerminal={onSwitchToTerminal}
        />,
      );

      // Open the Remediation commands <details> by clicking its summary
      fireEvent.click(screen.getByText("Remediation commands"));

      // Click the nvidia-smi --gpu-reset button (GPU 0 is selected by default)
      fireEvent.click(
        screen.getByRole("button", { name: "nvidia-smi --gpu-reset -i 0" }),
      );

      expect(onSwitchToTerminal).toHaveBeenCalled();
      expect(onPasteCommand).toHaveBeenCalledWith(
        expect.stringContaining("--gpu-reset"),
        "dgx-00",
      );
    });

    it("Clear All resets rmaStatus and bugReportCollected", () => {
      render(<FaultInjection />);

      fireEvent.click(screen.getByText("Clear All"));

      // updateGPU should be called for each GPU on dgx-00 with rmaStatus: "none"
      expect(mockUpdateGPU).toHaveBeenCalledWith(
        "dgx-00",
        expect.any(Number),
        expect.objectContaining({ rmaStatus: "none" }),
      );

      // setBugReportCollected should be called to reset the bug report flag
      expect(mockSetBugReportCollected).toHaveBeenCalledWith("dgx-00", false);
    });
  });
});
