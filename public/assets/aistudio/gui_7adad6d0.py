import os
os.environ["USE_HUB_KERNELS"] = "0"

import threading
import queue
import time
from pathlib import Path
import tkinter as tk
from tkinter import ttk, filedialog, messagebox

import torch

from docling.datamodel.accelerator_options import (
    AcceleratorDevice,
    AcceleratorOptions,
)
from docling.datamodel.base_models import ConversionStatus, InputFormat
from docling.datamodel.pipeline_options import (
    VlmConvertOptions,
    VlmPipelineOptions,
)
from docling.document_converter import DocumentConverter, ImageFormatOption
from docling.pipeline.vlm_pipeline import VlmPipeline


MODEL_PRESET = "granite_docling_v2_500m"
IMAGE_TYPES = (
    ("Image files", "*.png *.jpg *.jpeg *.tif *.tiff *.bmp *.webp"),
    ("All files", "*.*"),
)


def build_converter(use_flash_attn: bool, num_threads: int) -> DocumentConverter:
    vlm_options = VlmConvertOptions.from_preset(MODEL_PRESET)

    accel = AcceleratorOptions(
        device=AcceleratorDevice.CUDA,
        num_threads=num_threads,
    )
    if use_flash_attn:
        accel.cuda_use_flash_attention2 = True

    pipeline_options = VlmPipelineOptions(
        vlm_options=vlm_options,
        accelerator_options=accel,
    )

    return DocumentConverter(
        allowed_formats=[InputFormat.IMAGE],
        format_options={
            InputFormat.IMAGE: ImageFormatOption(
                pipeline_cls=VlmPipeline,
                pipeline_options=pipeline_options,
            )
        },
    )


class GraniteImageApp:
    def __init__(self, root):
        self.root = root
        self.root.title("Granite Docling V2 — Image to Text")
        self.root.geometry("850x650")
        self.root.minsize(720, 540)

        self.files = []
        self.events = queue.Queue()
        self.worker = None
        self.output_dir = tk.StringVar(value=str(Path.cwd() / "image_output"))
        self.flash_attn = tk.BooleanVar(value=False)
        self.status = tk.StringVar(value="Ready")
        self.gpu_text = tk.StringVar(value="Checking CUDA...")

        self._build_ui()
        self._check_gpu()
        self.root.after(100, self._process_events)

    def _build_ui(self):
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass

        outer = ttk.Frame(self.root, padding=16)
        outer.pack(fill="both", expand=True)

        header = ttk.Frame(outer)
        header.pack(fill="x", pady=(0, 12))
        ttk.Label(
            header,
            text="Granite Docling V2",
            font=("Segoe UI", 19, "bold"),
        ).pack(anchor="w")
        ttk.Label(
            header,
            text="Extract readable plain text from images using your NVIDIA GPU",
        ).pack(anchor="w", pady=(3, 0))

        gpu_frame = ttk.LabelFrame(outer, text="Hardware", padding=10)
        gpu_frame.pack(fill="x", pady=(0, 12))
        ttk.Label(gpu_frame, textvariable=self.gpu_text).pack(anchor="w")

        files_frame = ttk.LabelFrame(outer, text="Input images", padding=10)
        files_frame.pack(fill="both", expand=True, pady=(0, 12))

        list_area = ttk.Frame(files_frame)
        list_area.pack(fill="both", expand=True)

        self.file_list = tk.Listbox(
            list_area,
            selectmode=tk.EXTENDED,
            height=9,
            activestyle="dotbox",
            font=("Segoe UI", 10),
        )
        scrollbar = ttk.Scrollbar(
            list_area, orient="vertical", command=self.file_list.yview
        )
        self.file_list.configure(yscrollcommand=scrollbar.set)
        self.file_list.pack(side="left", fill="both", expand=True)
        scrollbar.pack(side="right", fill="y")

        file_buttons = ttk.Frame(files_frame)
        file_buttons.pack(fill="x", pady=(8, 0))
        ttk.Button(file_buttons, text="Add images…", command=self.add_images).pack(side="left")
        ttk.Button(file_buttons, text="Remove selected", command=self.remove_selected).pack(side="left", padx=6)
        ttk.Button(file_buttons, text="Clear list", command=self.clear_files).pack(side="left")

        output_frame = ttk.LabelFrame(outer, text="Output", padding=10)
        output_frame.pack(fill="x", pady=(0, 12))
        output_row = ttk.Frame(output_frame)
        output_row.pack(fill="x")
        ttk.Entry(output_row, textvariable=self.output_dir).pack(side="left", fill="x", expand=True)
        ttk.Button(output_row, text="Browse…", command=self.choose_output).pack(side="left", padx=(8, 0))

        options = ttk.Frame(output_frame)
        options.pack(fill="x", pady=(8, 0))
        ttk.Checkbutton(
            options,
            text="Use FlashAttention-2 (requires it to be installed)",
            variable=self.flash_attn,
        ).pack(side="left", padx=(18, 0))

        progress_frame = ttk.LabelFrame(outer, text="Conversion", padding=10)
        progress_frame.pack(fill="x", pady=(0, 12))
        self.progress = ttk.Progressbar(progress_frame, mode="determinate", maximum=100)
        self.progress.pack(fill="x")
        ttk.Label(progress_frame, textvariable=self.status).pack(anchor="w", pady=(6, 0))

        bottom = ttk.Frame(outer)
        bottom.pack(fill="x")
        self.convert_button = ttk.Button(
            bottom, text="Start conversion", command=self.start_conversion
        )
        self.convert_button.pack(side="right")
        ttk.Button(bottom, text="Open output folder", command=self.open_output).pack(side="right", padx=8)

        log_frame = ttk.LabelFrame(outer, text="Log", padding=8)
        log_frame.pack(fill="both", expand=True, pady=(12, 0))
        self.log = tk.Text(log_frame, height=7, wrap="word", state="disabled", font=("Consolas", 9))
        log_scroll = ttk.Scrollbar(log_frame, orient="vertical", command=self.log.yview)
        self.log.configure(yscrollcommand=log_scroll.set)
        self.log.pack(side="left", fill="both", expand=True)
        log_scroll.pack(side="right", fill="y")

    def _check_gpu(self):
        if torch.cuda.is_available():
            props = torch.cuda.get_device_properties(0)
            self.gpu_text.set(
                f"CUDA available  •  {props.name}  •  "
                f"{props.total_memory / 1024**3:.2f} GB VRAM  •  "
                f"PyTorch {torch.__version__} / CUDA {torch.version.cuda}"
            )
        else:
            self.gpu_text.set("CUDA is not available. This application requires a CUDA-capable NVIDIA GPU.")

    def _log(self, message):
        self.log.configure(state="normal")
        self.log.insert("end", message + "\n")
        self.log.see("end")
        self.log.configure(state="disabled")

    def add_images(self):
        selected = filedialog.askopenfilenames(
            title="Select images",
            filetypes=IMAGE_TYPES,
        )
        added = 0
        for item in selected:
            path = str(Path(item).resolve())
            if path not in self.files:
                self.files.append(path)
                self.file_list.insert("end", path)
                added += 1
        if added:
            self.status.set(f"{len(self.files)} image(s) selected")

    def remove_selected(self):
        indices = list(self.file_list.curselection())
        for index in reversed(indices):
            self.file_list.delete(index)
            del self.files[index]
        self.status.set(f"{len(self.files)} image(s) selected")

    def clear_files(self):
        self.files.clear()
        self.file_list.delete(0, "end")
        self.status.set("Ready")

    def choose_output(self):
        folder = filedialog.askdirectory(title="Choose output folder")
        if folder:
            self.output_dir.set(folder)

    def open_output(self):
        folder = Path(self.output_dir.get()).expanduser()
        if folder.exists():
            os.startfile(str(folder))
        else:
            messagebox.showinfo("Output folder", "The output folder does not exist yet.")

    def start_conversion(self):
        if self.worker and self.worker.is_alive():
            return
        if not self.files:
            messagebox.showwarning("No images", "Add at least one image first.")
            return
        if not torch.cuda.is_available():
            messagebox.showerror("CUDA unavailable", "PyTorch cannot access CUDA. Check your NVIDIA driver and CUDA-enabled PyTorch installation.")
            return

        output = Path(self.output_dir.get()).expanduser()
        try:
            output.mkdir(parents=True, exist_ok=True)
        except Exception as exc:
            messagebox.showerror("Output error", str(exc))
            return

        files = list(self.files)
        self.progress.configure(maximum=len(files), value=0)
        self.convert_button.configure(state="disabled")
        self.status.set("Starting...")
        self._log(f"Starting conversion of {len(files)} image(s).")
        self.worker = threading.Thread(
            target=self._convert_worker,
            args=(files, output, self.flash_attn.get()),
            daemon=True,
        )
        self.worker.start()

    def _convert_worker(self, files, output, flash_attn):
        try:
            props = torch.cuda.get_device_properties(0)
            self.events.put(("log", f"GPU: {props.name}"))
            self.events.put(("log", "Loading Granite Docling V2 model..."))
            converter = build_converter(flash_attn, os.cpu_count() or 4)

            load_start = time.perf_counter()
            converter.initialize_pipeline(InputFormat.IMAGE)
            self.events.put(("log", f"Model ready in {time.perf_counter() - load_start:.1f}s"))

            successful = 0
            failed = 0
            total_start = time.perf_counter()
            torch.cuda.reset_peak_memory_stats()

            for index, image_path in enumerate(files, start=1):
                path = Path(image_path)
                self.events.put(("status", f"Processing {index}/{len(files)}: {path.name}"))
                self.events.put(("log", f"[{index}/{len(files)}] {path.name}"))

                try:
                    result = converter.convert(str(path), raises_on_error=False)
                    if result.status not in (
                        ConversionStatus.SUCCESS,
                        ConversionStatus.PARTIAL_SUCCESS,
                    ):
                        failed += 1
                        self.events.put(("log", f"  FAILED: {result.errors}"))
                    else:
                        plain_text = result.document.export_to_text()
                        output_file = output / f"{path.stem}.txt"
                        output_file.write_text(plain_text, encoding="utf-8")
                        self.events.put(("log", f"  Saved plain text: {output_file}"))

                        successful += 1
                except Exception as exc:
                    failed += 1
                    self.events.put(("log", f"  ERROR: {type(exc).__name__}: {exc}"))

                self.events.put(("progress", index))

            torch.cuda.synchronize()
            elapsed = time.perf_counter() - total_start
            peak_alloc = torch.cuda.max_memory_allocated() / 1024**3
            peak_reserved = torch.cuda.max_memory_reserved() / 1024**3
            self.events.put(("log", "-" * 55))
            self.events.put(("log", f"Finished: {successful} successful, {failed} failed"))
            self.events.put(("log", f"Total conversion time: {elapsed:.2f}s"))
            self.events.put(("log", f"Average: {elapsed / len(files):.2f}s/image"))
            self.events.put(("log", f"Peak GPU allocated: {peak_alloc:.2f} GB"))
            self.events.put(("log", f"Peak GPU reserved: {peak_reserved:.2f} GB"))
            self.events.put(("done", f"Completed: {successful} successful, {failed} failed."))
            torch.cuda.empty_cache()

        except Exception as exc:
            self.events.put(("fatal", f"{type(exc).__name__}: {exc}"))

    def _process_events(self):
        try:
            while True:
                kind, payload = self.events.get_nowait()
                if kind == "log":
                    self._log(payload)
                elif kind == "status":
                    self.status.set(payload)
                elif kind == "progress":
                    self.progress.configure(value=payload)
                elif kind == "done":
                    self.status.set(payload)
                    self.convert_button.configure(state="normal")
                    messagebox.showinfo("Conversion finished", payload)
                elif kind == "fatal":
                    self.status.set("Conversion failed")
                    self.convert_button.configure(state="normal")
                    self._log("FATAL: " + payload)
                    messagebox.showerror("Conversion failed", payload)
        except queue.Empty:
            pass
        self.root.after(100, self._process_events)


if __name__ == "__main__":
    root = tk.Tk()
    app = GraniteImageApp(root)
    root.mainloop()
