/* Pages. BLUF: one render function per route; DOM built with ui.el, strings via i18n. */
(function () {
  "use strict";

  const el = ui.el, icon = ui.icon;

  function head(titleKey, subKey) {
    return el("div", { class: "page-head" },
      el("h1", null, t(titleKey)),
      subKey ? el("p", null, t(subKey)) : null
    );
  }

  function crumbs(items) {
    return el("nav", { class: "crumbs", "aria-label": t("a11y.breadcrumbs") },
      items.map(function (it, i) {
        if (i === items.length - 1 || !it.href) return el("span", { "aria-current": "page" }, it.label);
        return el("span", null,
          el("a", { href: it.href }, it.label),
          i < items.length - 1 ? el("span", { class: "muted" }, " / ") : null
        );
      })
    );
  }

  function statusBadge(status) {
    const map = {
      queued: ["info", t("job.queued")], running: ["warn", t("job.running")],
      succeeded: ["ok", t("job.succeeded")], failed: ["err", t("job.failed")],
      canceled: ["mute", t("job.canceled")],
      preparing: ["warn", t("dataset.preparing")], ready: ["ok", t("dataset.ready")],
      failed: ["err", t("dataset.failed")],
    };
    const m = map[status] || ["mute", status];
    return ui.badge(m[0], m[1]);
  }

  function fmtStep(step) {
    return step >= 1e9 ? "best" : String(step);
  }

  /* Reference select: uploaded voices plus dataset segments (segments convert
     on selection via /api/references/from_segment). pendingRefId re-selects the
     freshly created reference after the page reloads its data. */
  let pendingRefId = null;

  function buildRefSelect(references, segments, reload) {
    const refSel = el("select", { "aria-label": t("synth.reference") },
      el("optgroup", { label: t("refs.groupUploaded") },
        el("option", { value: "" }, t("synth.pickReference")),
        references.map(function (r) {
          return el("option", { value: r.id }, r.name + " (" + ui.fmtDuration(r.duration) + ")");
        })),
      segments.length ? el("optgroup", { label: t("refs.groupSegments") },
        segments.map(function (s) {
          const short = s.text.length > 40 ? s.text.slice(0, 40) + "…" : s.text;
          return el("option", { value: "seg:" + s.id },
            s.dataset_name + " · " + ui.fmtDuration(s.duration) + " · " + short);
        })) : null
    );
    refSel.addEventListener("change", function () {
      if (refSel.value.indexOf("seg:") === 0) {
        const segId = refSel.value.slice(4);
        refSel.disabled = true;
        api.post("/api/references/from_segment", { segment_id: segId })
          .then(function (res) {
            pendingRefId = res.id;
            ui.toast("ok", t("refs.added"));
            reload();
          })
          .catch(function (e) {
            refSel.disabled = false;
            ui.toast("err", e.message);
          });
      }
    });
    if (pendingRefId) {
      refSel.value = pendingRefId;
      pendingRefId = null;
    }
    return refSel;
  }

  /* Upload-a-reference card, reused by Synthesize and Compare. Calls onDone after
     a successful upload so the caller can re-render its selects. */
  function referenceUploaderCard(onDone) {
    const dz = ui.dropzone("audio/*", function (files) {
      if (!files.length) return;
      const fd = new FormData();
      fd.append("name", files[0].name.replace(/\.[^.]+$/, ""));
      fd.append("file", files[0], files[0].name);
      api.upload("/api/references", fd)
        .then(function () { ui.toast("ok", t("refs.added")); onDone(); })
        .catch(function (e) { ui.toast("err", e.message); });
    }, t("drop.audioHint"));
    return el("div", { class: "card mt-4" },
      el("h2", null, t("refs.addTitle")),
      dz.node);
  }

  function pollJob(jobId, onUpdate) {
    let stopped = false;
    window.addEventListener("vcl:route", function () { stopped = true; }, { once: true });
    async function tick() {
      if (stopped) return;
      let job;
      try { job = await api.get("/api/jobs/" + jobId); }
      catch (e) { setTimeout(tick, 3000); return; }
      onUpdate(job);
      if (["queued", "running"].includes(job.status)) setTimeout(tick, 1500);
    }
    tick();
    return { stop: function () { stopped = true; } };
  }

  /* ---------------- Home ---------------- */
  function pageHome(root) {
    root.appendChild(el("div", { class: "page-head" },
      el("h1", null, t("home.title")),
      el("p", { class: "mt-2" }, t("home.sub"))
    ));
    const steps = el("div", { class: "steps" });
    ["home.s1", "home.s2", "home.s3", "home.s4"].forEach(function (key, i) {
      steps.appendChild(el("div", { class: "step" },
        el("span", { class: "n" }, String(i + 1)),
        el("div", null, el("strong", null, t(key)))
      ));
    });
    root.appendChild(el("div", { class: "card" },
      el("div", { class: "row-between" },
        el("div", null, steps),
        el("a", { class: "btn btn-primary", href: "#/datasets" },
          t("home.cta"), icon("i-arrow-right", 16))
      )
    ));
    root.appendChild(el("div", { class: "card mt-4" },
      el("h2", null, t("home.enginesTitle")),
      el("p", { class: "muted small" }, t("home.enginesBody"))
    ));
  }

  /* ---------------- Datasets ---------------- */
  function pageDatasets(root) {
    root.appendChild(head("datasets.title", "datasets.sub"));

    const dz = ui.dropzone("audio/*", function (files) { openCreate(files); },
      t("drop.audioHint"));
    const uploadCard = el("div", { class: "card" },
      el("h2", null, t("datasets.upload")),
      dz.node
    );
    root.appendChild(uploadCard);

    const listWrap = el("div", { class: "mt-5" });
    root.appendChild(listWrap);

    function openCreate(files) {
      const nameInput = el("input", { type: "text", maxlength: "120", autocomplete: "off" });
      const err = el("div", { class: "error", role: "alert" });
      const body = el("div", null,
        el("div", { class: "field" },
          el("label", { for: "ds-name" }, t("datasets.nameLabel")),
          nameInput,
          el("p", { class: "hint" }, t("datasets.nameHint"))
        ),
        el("p", { class: "muted small" },
          t("datasets.filesChosen", { n: files.length })),
        err
      );
      const m = ui.modal(t("datasets.createTitle"), body, [
        { label: t("action.cancel") },
        {
          label: t("action.create"), kind: "btn-primary",
          onClick: function () {
            const name = nameInput.value.trim();
            if (!name) {
              err.textContent = t("datasets.nameRequired");
              nameInput.setAttribute("aria-invalid", "true");
              nameInput.focus();
              return false;
            }
            const fd = new FormData();
            fd.append("name", name);
            files.forEach(function (f) { fd.append("files", f, f.name); });
            const btn = m.box.querySelectorAll("button")[1];
            btn.disabled = true;
            api.upload("/api/datasets", fd)
              .then(function (res) {
                m.close();
                ui.toast("ok", t("datasets.prepStarted"));
                location.hash = "#/datasets/" + res.dataset_id;
              })
              .catch(function (e) {
                btn.disabled = false;
                err.textContent = e.message;
              });
            return false;
          },
        },
      ]);
      nameInput.id = "ds-name";
      setTimeout(function () { nameInput.focus(); }, 100);
    }

    async function load() {
      listWrap.replaceChildren(ui.skeletonBlock(4));
      let data;
      try { data = await api.get("/api/datasets"); }
      catch (e) { listWrap.replaceChildren(ui.emptyState("i-alert", e.message)); return; }
      if (!data.datasets.length) {
        listWrap.replaceChildren(ui.emptyState("i-database", t("datasets.empty"), t("datasets.emptySub")));
        return;
      }
      const table = el("table", { class: "tbl" },
        el("thead", null, el("tr", null,
          el("th", null, t("datasets.colName")),
          el("th", null, t("datasets.colStatus")),
          el("th", null, t("datasets.colSegments")),
          el("th", null, t("datasets.colDuration")),
          el("th", null, t("datasets.colCreated"))
        )),
        el("tbody", null, data.datasets.map(function (d) {
          const stats = d.stats || {};
          return el("tr", null,
            el("td", null, el("a", { href: "#/datasets/" + d.id }, d.name)),
            el("td", null, statusBadge(d.status)),
            el("td", { class: "mono" }, String(stats.segments ?? "-")),
            el("td", { class: "mono" }, ui.fmtDuration(stats.duration_out ?? 0)),
            el("td", { class: "mono muted" }, d.created_at.slice(0, 19).replace("T", " "))
          );
        }))
      );
      listWrap.replaceChildren(el("div", { class: "table-wrap" }, table));
      const anyPreparing = data.datasets.some(function (d) { return d.status === "preparing"; });
      if (anyPreparing && !listRefreshStopped) setTimeout(load, 3000);
    }
    let listRefreshStopped = false;
    window.addEventListener("vcl:route", function () { listRefreshStopped = true; }, { once: true });
    load();
  }

  /* ---------------- Dataset detail ---------------- */
  function pageDatasetDetail(root, id) {
    const title = el("h1", null, "…");
    const statsGrid = el("div", { class: "stat-grid mt-4" });
    const segWrap = el("div", { class: "mt-4" });
    const actions = el("div", { class: "row mt-4" });
    root.appendChild(crumbs([
      { label: t("nav.datasets"), href: "#/datasets" },
      { label: "…" },
    ]));
    root.appendChild(el("div", { class: "page-head row-between" },
      el("div", null, title, el("p", { class: "muted small mono" }, id)),
      actions
    ));
    root.appendChild(statsGrid);
    root.appendChild(el("div", { class: "prep-warnings mt-4", hidden: true }));
    root.appendChild(segWrap);

    let stopPoll = null;

    async function load() {
      if (stopPoll) { clearTimeout(stopPoll); stopPoll = null; }
      const list = await api.get("/api/datasets").catch(function (e) {
        segWrap.replaceChildren(ui.emptyState("i-alert", e.message));
        return null;
      });
      if (!list) return;
      const ds = list.datasets.find(function (d) { return d.id === id; });
      if (!ds) {
        segWrap.replaceChildren(ui.emptyState("i-alert", t("datasets.notFound")));
        return;
      }
      title.textContent = ds.name;
      crumbsFirstLabel(ds.name);
      const stats = ds.stats || {};
      statsGrid.replaceChildren(
        stat(t("stat.segments"), stats.segments ?? "-"),
        stat(t("stat.duration"), ui.fmtDuration(stats.duration_out ?? 0)),
        stat(t("stat.files"), (stats.files_total ?? 0) + (stats.files_failed ? " (" + stats.files_failed + " ✕)" : "")),
        stat(t("stat.sourceDur"), ui.fmtDuration(stats.duration_in ?? 0))
      );
      actions.replaceChildren(
        el("button", {
          class: "btn btn-secondary", type: "button",
          onclick: function () { rebuild(ds); },
        }, icon("i-refresh", 16), t("datasets.rebuild")),
        ds.status === "ready" ? el("a", { class: "btn btn-primary", href: "#/train?dataset=" + id },
          t("datasets.trainThis"), icon("i-arrow-right", 16)) : el("span")
      );
      const warnWrap = root.querySelector(".prep-warnings");
      if (warnWrap) {
        if (stats.warnings && stats.warnings.length) {
          warnWrap.replaceChildren(
            el("div", { class: "card", style: { borderColor: "var(--warn)" } },
              el("h2", null, t("segments.warningsTitle")),
              el("ul", { class: "small muted", style: { margin: "0", "padding-left": "1.2em" } },
                stats.warnings.map(function (w) { return el("li", null, w); })))
          );
          warnWrap.hidden = false;
        } else {
          warnWrap.replaceChildren();
          warnWrap.hidden = true;
        }
      }
      if (ds.status === "preparing") {
        segWrap.replaceChildren(
          el("div", { class: "card" },
            el("div", { class: "row-between" },
              el("span", { class: "muted" }, t("dataset.preparing")),
              el("span", { class: "spin", "aria-hidden": "true" }, icon("i-loader", 20))
            ),
            el("div", { class: "progress progress-indet mt-3" }, el("span"))
          )
        );
        stopPoll = setTimeout(load, 2500);
        return;
      }
      const segs = await api.get("/api/datasets/" + id + "/segments").catch(function () { return { segments: [] }; });
      if (!segs.segments.length) {
        segWrap.replaceChildren(ui.emptyState("i-file-audio", t("segments.empty")));
        return;
      }
      const tbody = el("tbody", null, segs.segments.map(function (s) {
        const includeCb = el("input", {
          type: "checkbox", checked: s.included,
          "aria-label": t("segments.include"),
        });
        includeCb.addEventListener("change", function () {
          api.patch("/api/segments/" + s.id, { included: includeCb.checked })
            .then(function () {
              ui.toast("ok", includeCb.checked ? t("segments.included") : t("segments.excluded"),
                { actionLabel: t("action.undo"), onAction: function () { includeCb.checked = !includeCb.checked; includeCb.dispatchEvent(new Event("change")); } });
            })
            .catch(function (e) { includeCb.checked = !includeCb.checked; ui.toast("err", e.message); });
        });
        const delBtn = el("button", {
          class: "btn btn-ghost btn-icon", type: "button", "aria-label": t("segments.delete"),
        }, icon("i-trash", 16));
        delBtn.addEventListener("click", function () {
          ui.confirmDanger(t("segments.delTitle"), t("segments.delBody"), t("action.delete")).then(function (ok) {
            if (!ok) return;
            api.del("/api/segments/" + s.id)
              .then(function () { ui.toast("ok", t("segments.deleted")); load(); })
              .catch(function (e) { ui.toast("err", e.message); });
          });
        });
        return el("tr", { style: { opacity: s.included ? "1" : "0.45" } },
          el("td", null, includeCb),
          el("td", null, ui.player(s.url, s.file)),
          el("td", null, s.text),
          el("td", { class: "mono muted" }, ui.fmtDuration(s.duration)),
          el("td", null, delBtn)
        );
      }));
      segWrap.replaceChildren(el("div", { class: "table-wrap" },
        el("table", { class: "tbl" },
          el("thead", null, el("tr", null,
            el("th", null, ""), el("th", null, t("segments.colAudio")),
            el("th", null, t("segments.colText")), el("th", null, t("segments.colDur")),
            el("th", null, "")
          )),
          tbody
        )
      ), el("p", { class: "small muted mt-3" },
        t("segments.hint", { n: segs.segments.filter(function (s) { return s.included; }).length })));
    }

    function crumbsFirstLabel(name) {
      const crumbsNode = root.querySelector(".crumbs");
      if (crumbsNode) crumbsNode.lastChild.textContent = name;
    }

    function rebuild(ds) {
      api.post("/api/datasets/" + ds.id + "/rebuild", { name: ds.name })
        .then(function () { ui.toast("ok", t("datasets.rebuildQueued")); load(); })
        .catch(function (e) { ui.toast("err", e.message); });
    }

    function stat(label, value) {
      return el("div", { class: "stat" },
        el("div", { class: "s-label" }, label),
        el("div", { class: "s-value" }, String(value))
      );
    }

    load();
  }

  /* ---------------- Training ---------------- */
  function pageTrain(root, query) {
    root.appendChild(head("train.title", "train.sub"));
    const formCard = el("div", { class: "card" });
    const runsWrap = el("div", { class: "mt-5" });
    root.appendChild(formCard);
    root.appendChild(runsWrap);
    let datasets = [];

    async function load() {
      formCard.replaceChildren(ui.skeletonBlock(3));
      const data = await api.get("/api/datasets").catch(function (e) {
        formCard.replaceChildren(ui.emptyState("i-alert", e.message));
        return null;
      });
      if (!data) return;
      datasets = data.datasets.filter(function (d) { return d.status === "ready"; });
      renderForm();
      renderRuns();
    }

    function field(labelText, hintText, input) {
      return el("div", { class: "field" },
        el("label", null, labelText), input,
        hintText ? el("p", { class: "hint" }, hintText) : null
      );
    }

    function renderForm() {
      if (!datasets.length) {
        formCard.replaceChildren(ui.emptyState("i-database", t("train.noDatasets"),
          t("train.noDatasetsSub")));
        return;
      }
      const select = el("select", { "aria-label": t("train.dataset") },
        datasets.map(function (d) {
          return el("option", { value: d.id, selected: query.dataset === d.id }, d.name);
        }));
      const nameIn = el("input", { type: "text", maxlength: "120", autocomplete: "off" });
      const epochsIn = el("input", { type: "number", min: "1", max: "500", value: "30" });
      const batchIn = el("input", { type: "number", min: "1", max: "64", value: "4" });
      const evalBatchIn = el("input", { type: "number", min: "1", max: "32", value: "4" });
      const lrIn = el("input", { type: "text", value: "5e-6", inputmode: "decimal" });
      const saveStepIn = el("input", { type: "number", min: "50", max: "10000", value: "500" });
      const err = el("div", { class: "error", role: "alert" });
      const submit = el("button", { class: "btn btn-primary", type: "submit" },
        icon("i-cpu", 16), t("train.start"));

      const form = el("form", { novalidate: "novalidate" },
        el("h2", null, t("train.newRun")),
        field(t("train.nameLabel"), t("train.nameHint"), nameIn),
        field(t("train.datasetLabel"), t("train.datasetHint"), select),
        el("div", { class: "form-row" },
          field(t("train.epochs"), t("train.epochsHint"), epochsIn),
          field(t("train.batch"), t("train.batchHint"), batchIn),
          field(t("train.evalBatch"), null, evalBatchIn),
          field(t("train.saveStep"), t("train.saveStepHint"), saveStepIn),
          field(t("train.lr"), t("train.lrHint"), lrIn)
        ),
        err, submit
      );
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        err.textContent = "";
        const lr = Number(lrIn.value);
        if (!nameIn.value.trim()) { err.textContent = t("train.nameRequired"); nameIn.focus(); return; }
        if (!(lr > 0)) { err.textContent = t("train.lrInvalid"); lrIn.focus(); return; }
        submit.disabled = true;
        api.post("/api/runs", {
          name: nameIn.value.trim(),
          dataset_id: select.value,
          epochs: Number(epochsIn.value),
          batch_size: Number(batchIn.value),
          eval_batch_size: Number(evalBatchIn.value),
          lr: lr,
          save_step: Number(saveStepIn.value),
        }).then(function (res) {
          ui.toast("ok", t("train.started"));
          submit.disabled = false;
          renderRuns();
          pollRun(res.run_id);
        }).catch(function (e2) {
          submit.disabled = false;
          err.textContent = e2.message;
        });
      });
      formCard.replaceChildren(form);
    }

    async function renderRuns() {
      const data = await api.get("/api/runs").catch(function () { return { runs: [] }; });
      if (!data.runs.length) {
        runsWrap.replaceChildren(ui.emptyState("i-cpu", t("train.noRuns"), t("train.noRunsSub")));
        return;
      }
      runsWrap.replaceChildren(el("h2", { class: "mt-2" }, t("train.runs")));
      data.runs.forEach(function (r) { runsWrap.appendChild(runCard(r)); });
      data.runs.filter(function (r) { return r.status === "running"; })
        .forEach(function (r) { pollRun(r.id); });
    }

    function runCard(r) {
      const progress = el("div", { class: "progress mt-3" }, el("span", { style: { width: "0%" } }));
      const ckptWrap = el("div", { class: "row mt-3 run-ckpts" },
        r.checkpoints.length
          ? el("span", { class: "small muted" },
              t("train.checkpoints", { n: r.checkpoints.length }),
              " " + r.checkpoints.map(function (c) { return "step " + fmtStep(c.step); }).join(", "))
          : el("span", { class: "small muted" }, t("train.noCkptYet"))
      );
      const card = el("div", { class: "card" },
        el("div", { class: "row-between" },
          el("div", null,
            el("strong", null, r.name),
            el("span", { class: "engine-tag" }, "  " + r.id),
          ),
          statusBadge(r.status)
        ),
        r.status === "failed" && r.error
          ? el("p", { class: "small mt-2", style: { color: "var(--err)" } }, r.error)
          : null,
        r.status === "running" ? progress : null,
        ckptWrap
      );
      card.dataset.runId = r.id;
      return card;
    }

    function pollRun(runId) {
      let stopped = false;
      window.addEventListener("vcl:route", function () { stopped = true; }, { once: true });
      async function tick() {
        if (stopped) return;
        let p;
        try { p = await api.get("/api/runs/" + runId + "/progress"); }
        catch (e) { return; }
        if (p.progress_file) {
          const cardEl = runsWrap.querySelector("[data-run-id='" + runId + "']");
          if (cardEl) {
            const bar = cardEl.querySelector(".progress > span");
            if (bar) bar.style.width = p.progress_file.percent + "%";
            let lossTxt = "";
            const L = p.progress_file.loss;
            if (L !== undefined && L !== null) {
              const lv = (typeof L === "object")
                ? (L.loss !== undefined ? L.loss : Object.values(L)[0])
                : L;
              if (typeof lv === "number") lossTxt = "  loss " + lv.toFixed(4);
            }
            const stepTxt = "step " + p.progress_file.step + " / " + p.progress_file.total_steps + lossTxt;
            let info = cardEl.querySelector(".run-info");
            if (!info) {
              info = el("div", { class: "small mono muted run-info mt-2" });
              cardEl.appendChild(info);
            }
            info.textContent = stepTxt;
            const ckEl = cardEl.querySelector(".run-ckpts");
            if (ckEl && p.checkpoints && p.checkpoints.length) {
              ckEl.replaceChildren(el("span", { class: "small muted" },
                t("train.checkpoints", { n: p.checkpoints.length }),
                " " + p.checkpoints.map(function (c) {
                  return "step " + fmtStep(c.step);
                }).join(", ")));
            }
          }
        }
        if (p.job_status === "running" || p.job_status === "queued") {
          setTimeout(tick, 2000);
        } else if (p.job_status === "succeeded" || p.job_status === "failed") {
          renderRuns();
        }
      }
      tick();
    }

    load();
  }

  /* ---------------- Synthesize ---------------- */
  function pageSynthesize(root) {
    root.appendChild(head("synth.title", "synth.sub"));
    const card = el("div", { class: "card" });
    const outWrap = el("div", { class: "mt-4" });
    const histWrap = el("div", { class: "mt-5" });
    root.appendChild(card);
    root.appendChild(referenceUploaderCard(function () { load(); }));
    root.appendChild(outWrap); root.appendChild(histWrap);
    let references = [], checkpoints = [], segments = [];

    async function load() {
      card.replaceChildren(ui.skeletonBlock(3));
      const refs = await api.get("/api/references").catch(function () { return { references: [] }; });
      const runs = await api.get("/api/runs").catch(function () { return { runs: [] }; });
      const segs = await api.get("/api/segments").catch(function () { return { segments: [] }; });
      references = refs.references;
      segments = segs.segments;
      checkpoints = runs.runs.flatMap(function (r) {
        return r.checkpoints.map(function (c) { return { id: c.id, label: r.name + " · " + fmtStep(c.step) }; });
      });
      renderForm();
      renderHistory();
    }

    function renderForm() {
      const text = el("textarea", { maxlength: "5000", "aria-label": t("synth.text") });
      const refSel = buildRefSelect(references, segments, load);
      const ckptSel = el("select", { "aria-label": t("synth.checkpoint"), disabled: true },
        el("option", { value: "" }, t("synth.pickCheckpoint")),
        checkpoints.map(function (c) { return el("option", { value: c.id }, c.label); }));
      const radios = [
        ["xtts_zero", t("synth.engineXtts")],
        ["qwen_zero", t("synth.engineQwen")],
        ["xtts_finetuned", t("synth.engineFinetuned")],
      ].map(function (r, i) {
        const input = el("input", {
          type: "radio", name: "engine", value: r[0],
          checked: i === 0 && references.length > 0,
        });
        input.addEventListener("change", function () {
          // every engine uses the reference (XTTS speaker conditioning, Qwen
          // clone); only the checkpoint select is engine-specific
          ckptSel.disabled = input.value !== "xtts_finetuned" || !input.checked;
          refSel.disabled = false;
        });
        return el("label", { class: "switch" }, input,
          el("span", { class: "track", "aria-hidden": "true" }), el("span", null, r[1]));
      });
      const err = el("div", { class: "error", role: "alert" });
      const submit = el("button", { class: "btn btn-primary", type: "submit" },
        icon("i-wand", 16), t("synth.generate"));

      const form = el("form", { novalidate: "novalidate" },
        el("h2", null, t("synth.new")),
        el("div", { class: "field" },
          el("label", null, t("synth.textLabel")), text,
          el("p", { class: "hint" }, t("synth.textHint"))),
        el("div", { class: "row" }, radios),
        el("div", { class: "form-row mt-3" },
          el("div", { class: "field" }, el("label", null, t("synth.referenceLabel")), refSel),
          el("div", { class: "field" }, el("label", null, t("synth.checkpointLabel")), ckptSel)
        ),
        err, submit
      );
      if (!references.length) {
        form.insertBefore(
          el("p", { class: "small" }, t("synth.noRefs"), " ",
            el("a", { href: "#/compare" }, t("synth.addRefsHere"))),
          err
        );
      }
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        err.textContent = "";
        const engine = form.querySelector("input[name=engine]:checked");
        if (!text.value.trim()) { err.textContent = t("synth.textRequired"); text.focus(); return; }
        if (!engine) { err.textContent = t("synth.pickEngine"); return; }
        if (!refSel.value) {
          err.textContent = t("synth.refRequired"); refSel.focus(); return;
        }
        if (engine.value === "xtts_finetuned" && !ckptSel.value) {
          err.textContent = t("synth.ckptRequired"); ckptSel.focus(); return;
        }
        submit.disabled = true;
        outWrap.replaceChildren(el("div", { class: "card" },
          el("div", { class: "row" },
            el("span", { class: "spin", "aria-hidden": "true" }, icon("i-loader", 20)),
            el("span", { class: "muted" }, t("synth.working"))),
          el("div", { class: "progress progress-indet mt-3" }, el("span"))
        ));
        api.post("/api/synthesize", {
          text: text.value.trim(),
          engine: engine.value,
          reference_id: refSel.value || null,
          checkpoint_id: ckptSel.value || null,
          language: "ru",
        }).then(function (res) {
          pollJob(res.job_id, function (job) {
            if (job.status === "succeeded") {
              submit.disabled = false;
              const r = job.result;
              outWrap.replaceChildren(el("div", { class: "card" },
                el("div", { class: "row-between" },
                  el("strong", null, t("synth.result")),
                  el("div", { class: "row" },
                    el("span", { class: "small muted" }, t("compare.similarity") + ":"),
                    ui.simScore(r.similarity),
                    el("a", { class: "btn btn-ghost btn-icon", href: r.file, download: "synth.wav",
                      "aria-label": t("a11y.download") }, icon("i-download", 16))
                  )
                ),
                el("div", { class: "mt-3" }, ui.player(r.file, text.value.trim().slice(0, 80)))
              ));
              renderHistory();
            } else if (job.status === "failed") {
              submit.disabled = false;
              outWrap.replaceChildren(ui.emptyState("i-alert", t("synth.failed"), job.error));
            }
          });
        }).catch(function (e2) {
          submit.disabled = false;
          outWrap.replaceChildren();
          err.textContent = e2.message;
        });
      });
      card.replaceChildren(form);
    }

    async function renderHistory() {
      const data = await api.get("/api/outputs?limit=20").catch(function () { return { outputs: [] }; });
      if (!data.outputs.length) { histWrap.replaceChildren(); return; }
      histWrap.replaceChildren(
        el("h2", null, t("synth.history")),
        el("div", { class: "table-wrap" },
          el("table", { class: "tbl" },
            el("thead", null, el("tr", null,
              el("th", null, t("synth.colAudio")), el("th", null, t("synth.colEngine")),
              el("th", null, t("compare.similarity")), el("th", null, t("synth.colText"))
            )),
            el("tbody", null, data.outputs.map(function (o) {
              return el("tr", null,
                el("td", null, ui.player(o.file, o.created_at.slice(0, 19).replace("T", " "))),
                el("td", null, el("span", { class: "engine-tag" }, o.engine)),
                el("td", null, ui.simScore(o.similarity)),
                el("td", { class: "small muted" }, o.text.length > 90 ? o.text.slice(0, 90) + "…" : o.text)
              );
            }))
          ))
      );
    }

    load();
  }

  /* ---------------- Compare ---------------- */
  function pageCompare(root) {
    root.appendChild(head("compare.title", "compare.sub"));
    const card = el("div", { class: "card" });
    const grid = el("div", { class: "compare-grid mt-5" });
    root.appendChild(card);
    root.appendChild(referenceUploaderCard(function () { load(); }));
    root.appendChild(grid);
    let references = [], checkpoints = [], segments = [];

    async function load() {
      card.replaceChildren(ui.skeletonBlock(3));
      const refs = await api.get("/api/references").catch(function () { return { references: [] }; });
      const runs = await api.get("/api/runs").catch(function () { return { runs: [] }; });
      const segs = await api.get("/api/segments").catch(function () { return { segments: [] }; });
      references = refs.references;
      segments = segs.segments;
      checkpoints = runs.runs.flatMap(function (r) {
        return r.checkpoints.map(function (c) { return { id: c.id, label: r.name + " · " + fmtStep(c.step) }; });
      });
      renderForm();
    }

    function renderForm() {
      if (!references.length) {
        card.replaceChildren(ui.emptyState("i-mic", t("compare.noRefs"), t("compare.noRefsSub")));
        return;
      }
      const text = el("textarea", { maxlength: "5000", "aria-label": t("synth.text") });
      text.value = t("compare.sampleText");
      const refSel = buildRefSelect(references, segments, load);
      const refPlayerWrap = el("div", { class: "mt-2" });
      function renderRefPlayer() {
        const ref = references.find(function (r) { return r.id === refSel.value; });
        refPlayerWrap.replaceChildren(ref ? ui.player(ref.url, t("compare.reference")) : el("span"));
      }
      refSel.addEventListener("change", renderRefPlayer);

      const engineChecks = [
        ["xtts_zero", t("synth.engineXtts"), true],
        ["qwen_zero", t("synth.engineQwen"), true],
        ["xtts_finetuned", t("synth.engineFinetuned"), checkpoints.length > 0],
      ].map(function (e) {
        const cb = el("input", { type: "checkbox", value: e[0], checked: e[2] });
        return { input: cb, label: el("label", { class: "switch" }, cb,
          el("span", { class: "track", "aria-hidden": "true" }), el("span", null, e[1])) };
      });
      const ckptList = el("div", { class: "row mt-2" },
        checkpoints.length
          ? checkpoints.map(function (c) {
              const cb = el("input", { type: "checkbox", value: c.id, checked: true });
              return el("label", { class: "switch" }, cb,
                el("span", { class: "track", "aria-hidden": "true" }),
                el("span", { class: "small" }, c.label));
            })
          : el("span", { class: "small muted" }, t("compare.noCkpts"))
      );
      const err = el("div", { class: "error", role: "alert" });
      const submit = el("button", { class: "btn btn-primary", type: "submit" },
        icon("i-compare", 16), t("compare.run"));

      const form = el("form", { novalidate: "novalidate" },
        el("h2", null, t("compare.setup")),
        el("div", { class: "field" }, el("label", null, t("synth.textLabel")), text),
        el("div", { class: "form-row" },
          el("div", { class: "field" }, el("label", null, t("synth.referenceLabel")), refSel,
            refPlayerWrap)),
        el("div", { class: "field" },
          el("label", null, t("compare.enginesLabel")),
          el("div", { class: "row" }, engineChecks.map(function (e) { return e.label; })),
          ckptList),
        err, submit
      );
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        err.textContent = "";
        const engines = engineChecks.filter(function (e) { return e.input.checked; })
          .map(function (e) { return e.input.value; });
        const ckptIds = Array.from(ckptList.querySelectorAll("input:checked"))
          .map(function (cb) { return cb.value; });
        if (engines.length < 1) { err.textContent = t("compare.pickOne"); return; }
        if (engines.includes("xtts_finetuned") && !ckptIds.length) {
          err.textContent = t("compare.pickCkpt"); return;
        }
        submit.disabled = true;
        grid.replaceChildren();
        api.post("/api/compare", {
          text: text.value.trim(),
          reference_id: refSel.value,
          engines: engines,
          checkpoint_ids: ckptIds,
        }).then(function (res) {
          ui.toast("info", t("compare.queued", { n: res.jobs.length }));
          res.jobs.forEach(function (j) { grid.appendChild(compareCard(j)); });
          submit.disabled = false;
        }).catch(function (e2) {
          submit.disabled = false;
          err.textContent = e2.message;
        });
      });
      card.replaceChildren(form);
      renderRefPlayer();
    }

    function compareCard(jobSpec) {
      const body = el("div", null,
        el("div", { class: "row" },
          el("span", { class: "spin", "aria-hidden": "true" }, icon("i-loader", 18)),
          el("span", { class: "muted small" }, t("job.queued"))
        )
      );
      const card = el("div", { class: "card" },
        el("div", { class: "row-between" },
          el("span", { class: "engine-tag" }, jobSpec.label),
          el("span", { class: "cc-status" })
        ),
        el("div", { class: "mt-3" }, body)
      );
      pollJob(jobSpec.job_id, function (job) {
        const st = card.querySelector(".cc-status");
        st.replaceChildren(statusBadge(job.status));
        if (job.status === "succeeded") {
          const r = job.result;
          body.replaceChildren(
            ui.player(r.file, null),
            el("div", { class: "row-between mt-3" },
              el("span", { class: "small muted" }, t("compare.similarity")),
              ui.simScore(r.similarity)
            ),
            el("a", { class: "btn btn-ghost btn-icon mt-2", href: r.file, download: jobSpec.label + ".wav",
              "aria-label": t("a11y.download") }, icon("i-download", 16))
          );
        } else if (job.status === "failed") {
          body.replaceChildren(el("p", { class: "small", style: { color: "var(--err)" } },
            job.error || t("synth.failed")));
        } else if (job.status === "canceled") {
          body.replaceChildren(el("p", { class: "small muted" }, t("job.canceled")));
        } else if (job.status === "running") {
          body.replaceChildren(
            el("div", { class: "row" },
              el("span", { class: "spin", "aria-hidden": "true" }, icon("i-loader", 18)),
              el("span", { class: "muted small" }, t("job.running"))
            ),
            el("div", { class: "progress progress-indet mt-3" }, el("span"))
          );
        }
      });
      return card;
    }

    load();
  }

  /* ---------------- Jobs ---------------- */
  function pageJobs(root) {
    root.appendChild(head("jobs.title", "jobs.sub"));
    const wrap = el("div");
    root.appendChild(wrap);
    let timer = null;

    async function load() {
      const data = await api.get("/api/jobs?limit=100").catch(function (e) {
        wrap.replaceChildren(ui.emptyState("i-alert", e.message));
        return null;
      });
      if (!data) return;
      if (!data.jobs.length) {
        wrap.replaceChildren(ui.emptyState("i-list", t("jobs.empty")));
        return;
      }
      wrap.replaceChildren(el("div", { class: "table-wrap" },
        el("table", { class: "tbl" },
          el("thead", null, el("tr", null,
            el("th", null, t("jobs.colType")), el("th", null, t("jobs.colStatus")),
            el("th", null, t("jobs.colProgress")), el("th", null, t("jobs.colCreated")),
            el("th", null, "")
          )),
          el("tbody", null, data.jobs.map(function (j) {
            const bar = el("div", { class: "progress", style: { minWidth: "120px" } },
              el("span", { style: { width: (j.progress || 0) + "%" } }));
            const cancelBtn = el("button", {
              class: "btn btn-ghost btn-icon", type: "button",
              "aria-label": t("action.cancel"),
            }, icon("i-x", 16));
            cancelBtn.addEventListener("click", function () {
              api.post("/api/jobs/" + j.id + "/cancel")
                .then(function () { ui.toast("ok", t("jobs.canceled")); load(); })
                .catch(function (e) { ui.toast("err", e.message); });
            });
            return el("tr", null,
              el("td", null, el("span", { class: "engine-tag" }, j.type)),
              el("td", null, statusBadge(j.status)),
              el("td", null, ["running", "queued"].includes(j.status) ? bar :
                el("span", { class: "mono small muted" }, j.error ? j.error.slice(0, 60) : "-")),
              el("td", { class: "mono muted" }, j.created_at.slice(0, 19).replace("T", " ")),
              el("td", null, j.status === "queued" ? cancelBtn : el("span"))
            );
          }))
        )));
      const active = data.jobs.some(function (j) { return ["queued", "running"].includes(j.status); });
      if (active && !timer) timer = setTimeout(function () { timer = null; load(); }, 3000);
    }

    load();
    window.addEventListener("vcl:route", function () {
      if (timer) { clearTimeout(timer); timer = null; }
    }, { once: true });
  }

  /* ---------------- System ---------------- */
  function pageSystem(root) {
    root.appendChild(head("system.title", "system.sub"));
    const statsWrap = el("div", { class: "stat-grid" });
    const modelsWrap = el("div", { class: "mt-5" });
    const logsWrap = el("div", { class: "mt-5" });
    root.appendChild(statsWrap); root.appendChild(modelsWrap); root.appendChild(logsWrap);
    let logModule = "worker";

    async function load() {
      const s = await api.get("/api/system").catch(function (e) {
        statsWrap.replaceChildren(ui.emptyState("i-alert", e.message));
        return null;
      });
      if (!s) return;
      statsWrap.replaceChildren(
        stat(t("system.version"), s.version),
        stat(t("system.uptime"), ui.fmtDuration(s.uptime_seconds)),
        stat(t("system.disk"), Math.round(s.disk.used_mb / 1024) + " / " + Math.round(s.disk.total_mb / 1024) + " GB"),
        stat(t("system.worker"), (function () {
          if (!s.worker_last_beat) return t("system.noBeat");
          const secs = Math.round((Date.now() - new Date(s.worker_last_beat).getTime()) / 1000);
          return isNaN(secs) ? t("system.noBeat") : t("system.beatAgo", { s: Math.max(0, secs) });
        })()),
        stat(t("system.gpu"), s.worker_gpu || "?")
      );
      const modelRows = Object.keys(s.models).map(function (k) {
        const m = s.models[k];
        return el("tr", null,
          el("td", null, el("span", { class: "engine-tag" }, k)),
          el("td", null, m.downloaded ? ui.badge("ok", t("system.modelReady")) : ui.badge("mute", t("system.modelMissing"))),
          el("td", { class: "mono" }, ui.fmtBytes(m.size_mb))
        );
      });
      modelsWrap.replaceChildren(
        el("h2", null, t("system.models")),
        el("div", { class: "table-wrap" },
          el("table", { class: "tbl" },
            el("thead", null, el("tr", null,
              el("th", null, t("system.colModel")), el("th", null, t("system.colStatus")),
              el("th", null, t("system.colSize")))),
            el("tbody", null, modelRows)))
      );
      loadLogs();
    }

    function stat(label, value) {
      return el("div", { class: "stat" },
        el("div", { class: "s-label" }, label),
        el("div", { class: "s-value", style: { fontSize: "var(--step-0)" } }, String(value))
      );
    }

    async function loadLogs() {
      const data = await api.get("/api/logs?module=" + logModule + "&lines=120").catch(function () { return { lines: [] }; });
      const sel = el("select", { "aria-label": t("system.logModule") },
        el("option", { value: "worker", selected: logModule === "worker" }, "worker.log"),
        el("option", { value: "web", selected: logModule === "web" }, "web.log"));
      sel.addEventListener("change", function () { logModule = sel.value; loadLogs(); });
      const view = el("div", { class: "log-view", role: "log" },
        data.lines.length
          ? data.lines.map(function (l) {
              const lvl = (l.level || "INFO").toLowerCase();
              const line = l.message !== undefined
                ? l.ts_local + " [" + lvl + "] " + l.message
                : JSON.stringify(l);
              return el("div", { class: lvl === "error" ? "lv-err" : lvl === "warning" ? "lv-warn" : "lv-info" }, line);
            })
          : [el("div", { class: "lv-info" }, t("system.noLogs"))]
      );
      logsWrap.replaceChildren(
        el("div", { class: "row-between" },
          el("h2", null, t("system.logs")), sel),
        view
      );
    }

    load();
  }

  /* ---------------- 404 ---------------- */
  function pageNotFound(root) {
    root.appendChild(ui.emptyState("i-alert", t("notfound.title"), t("notfound.sub")));
    root.appendChild(el("div", { class: "mt-4" },
      el("a", { class: "btn btn-secondary", href: "#/" }, t("notfound.home"))));
  }

  window.pages = {
    home: pageHome,
    datasets: pageDatasets,
    datasetDetail: pageDatasetDetail,
    train: pageTrain,
    synthesize: pageSynthesize,
    compare: pageCompare,
    jobs: pageJobs,
    system: pageSystem,
    notFound: pageNotFound,
  };
})();
