# Model and reference review

Reviewed 2026-12-10. No model weights, label tables, or reference sequences were present in the greenfield workspace.

## Candidate model: MicrobeRT (JHU APL)

The MicrobeRT model card provides pretrained task-specific checkpoints for hierarchical taxonomy, antimicrobial resistance, and pathogenicity. The taxonomy model family uses short-read/long-read sequencing data and includes models fine-tuned from DNABERT-2, HyenaDNA, and Nucleotide Transformer. The card's example taxonomy labels default to superkingdom, phylum, and genus; the associated dataset also describes species labels. The app must read the selected checkpoint's own metadata to determine its actual output ranks.

The dataset documentation says taxonomy data was collected from GenBank and RefSeq for bacteria, archaea, viruses, fungi, and selected potential host organisms. It describes identity-based clustering and a held-out test subset. These are the authors' dataset and evaluation descriptions, not an independent validation of this application. The associated paper is a November 2026 bioRxiv preprint. The code repository and model card list MIT licenses, but base-model and data-processor artifacts have their own terms and supply-chain implications that must be checked before redistributing a bundle.

The available DNABERT-2 taxonomy bundle lists roughly 1.01 GB of weight files (about 468 MB base weights and 545 MB fine-tuned weights), plus tokenizers, configuration, and a serialized `data_processor.pkl`. Loading a pickle can execute code. Do not load a checkpoint or pickle from an untrusted source. The upstream inference script requires the MicrobeRT source tree, base-model files, data-processor files, and trained weights. It can run locally, but was not installed or exercised in this workspace. DNABERT-2 may also have hardware-specific Triton incompatibilities documented by its maintainers.

Decision: MicrobeRT is the strongest current pretrained candidate to integrate as an **optional, locally hosted research inference backend**. The project does not report its predictions as calibrated pathogen probabilities, clinical conclusions, or independent evidence. Model weights and runtime were not downloaded, and inference is therefore currently unavailable in the shipped app. Keep the baseline behavior explicit until a supported checkpoint is installed and the output mapping and inference path have been executed on target hardware.

Sources: [MicrobeRT model card and example inference](https://huggingface.co/jhuapl-bio/microbert), [MicrobeRT source and runtime requirements](https://github.com/jhuapl-bio/microbert), [MicrobeRT dataset documentation](https://huggingface.co/datasets/jhuapl-bio/microbert), [MicrobeRT preprint](https://www.biorxiv.org/content/10.64898/2026.11.03.763945v1).

## Other candidates

| Candidate | Fit | Decision |
|---|---|---|
| DNABERT-S | Species-aware DNA embeddings support species differentiation. Embeddings alone do not provide a pathogen label or pathogenicity probability. | Not used as a classifier. |
| DNABERT-2 | General multi-species genomic foundation model; masked-language pretraining does not itself classify taxa or pathogenicity. | Prefer its MicrobeRT fine-tuned checkpoint over an untrained foundation model if it is eventually installed. |
| Nucleotide Transformer v2 | Multi-species foundation models; sizes and downstream task scope vary. | Prefer a task-specific checkpoint and exact model card over a foundation model alone. |

Sources: [DNABERT-S paper](https://doi.org/10.1093/bioinformatics/btaf188), [DNABERT-2 paper](https://openreview.net/forum?id=oMLYahBRzT), [Nucleotide Transformer study](https://www.nature.com/articles/s41592-024-02523-z).

## Current analysis behavior

Offline sequence QC is available immediately. A bounded Smith–Waterman local alignment can compare sequences against a user-imported FASTA collection whose provenance is mandatory (source URL, version, download date, license, attribution, accession, taxid, and organism label). It reports identity and query coverage as local reference similarity only. No reference collection is bundled. Weak or absent matches remain inconclusive. It does not infer pathogenicity.

The alignment routine limits dynamic-programming work and the total comparison budget. For large curated collections, use a properly versioned local BLAST+ database rather than scanning a large catalog in JavaScript. NCBI documents [local BLAST database downloads](https://blast.ncbi.nlm.nih.gov/doc/blast-help/downloadblastdata.html) and a [database download guide](https://www.ncbi.nlm.nih.gov/books/NBK569850/).

## Dataset and validation status

No dataset was provided, downloaded, counted, or imported, and no model was independently evaluated. Any future model evaluation should use group-aware splits that prevent overlapping fragments or closely related strains from leaking between training and test sets. Report per-class precision/recall, macro and weighted F1, confusion matrix, top-k accuracy, calibration, and an explicit unknown/inconclusive outcome. Foundation-model benchmarks and the MicrobeRT authors' reported metrics are not validation results for this application.
