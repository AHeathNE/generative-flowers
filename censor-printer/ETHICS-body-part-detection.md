# NudeNet and automatic body-part detection: an ethics and options note

Written 2026-10-06 for the Censor Printer. Short version: NudeNet's training data has a documented, serious
provenance problem, and I could not find an alternative that localizes body parts and has clean, documented data.
So the Censor Printer detects faces and text automatically, and leaves body parts to the manual brush, box and band.

## 1. What is known about NudeNet

**The dataset had child sexual abuse material (CSAM) in it.**
In 2025 the Canadian Centre for Child Protection (C3P) analysed the NudeNet *dataset* (700,000+ images harvested
from social media, image hosts and adult sites). It identified roughly 680 images of child sexual abuse or
exploitation: over 120 depicting identified victims, about 70 of pre-pubescent children, about 130 of
post-pubescent children. The dataset had been hosted on Academic Torrents since June 2019, and C3P sent a
removal notice. C3P found 250+ academic works that used the dataset, or classifiers trained on it.
([C3P press release](https://www.protectchildren.ca/en/press-and-media/news-releases/2025/csam-nude-net),
[Cybernews](https://cybernews.com/news/nudenet-dataset-contained-child-abuse-material/))

**It was found by accident, and it cost someone their account.**
A developer downloaded the dataset to benchmark an app, Google detected CSAM in his Drive and suspended his
14-year account, and C3P's investigation followed. The account was restored after press inquiries.
([GIGAZINE](https://gigazine.net/gsc_news/en/20251212-developer-ai-data-google-ban/))

**Consent was never part of the picture.**
The images came from people who never agreed to be in a training set, many from adult sites or reposted
intimate images. A 2025 position paper argues that researchers who collect and redistribute nonconsensual nude
images for nudity-detection work perpetuate image-based sexual abuse, and urges the field to stop.
([arXiv 2510.22423](https://arxiv.org/abs/2510.22423))

**It is not even a good detector for everyone.**
One secondary source reports the training data skewed female, so male anatomy scores about 3x lower. I haven't
verified that independently. If true, it means more missed censoring, not less.

## 2. The thing I can't tell you: do the detector weights inherit the problem?

The C3P finding is about the **classifier dataset**. The detector you'd actually install is a separate model:
- v2 was trained on ~160,000 *auto-labelled* images; the README says part of that data was released on GitHub.
- The current weights (3.4, YOLOv8n/m based, June 2024) have no training-data description in the README at all.

I could not establish whether the detector's images overlap with the flagged set, or whether the auto-labelling used
models trained on it. That is unverified, not cleared. Also, a model trained on contaminated data isn't itself CSAM,
but using it still benefits from the exploitation of the people in those images.

Repository facts, checked via the GitHub API: licence is **AGPL-3.0** (older releases were MIT; I earlier said
MIT, which no longer holds for current code), last pushed 2026-06-09, the maintainer is asking for a new maintainer.

## 3. Where I land

- Running the model locally for protective censoring does little *new* harm; nothing is stored, shared or generated.
- But the data behind it is the issue: nonconsensual images, plus a confirmed CSAM contamination in the sibling
  dataset and no published audit of the detector's own data. "Probably fine" isn't good enough when the open
  question is whether the weights were trained on abuse material.
- Reasonable people can differ on how much to weigh this against a protective use. I would not use it without
  the maintainer or a third party documenting the detector's training data, so I did not install it.

## 4. Alternatives I looked at (option 3)

None localizes body parts *and* has clean, documented data.

| Option | Localizes? | Training data (as documented) | Notes |
| --- | --- | --- | --- |
| [Falconsai/nsfw_image_detection](https://huggingface.co/Falconsai/nsfw_image_detection) | No, whole-image yes/no | "proprietary dataset of 80,000 images" (undisclosed), ViT pre-trained on ImageNet-21k | Can't draw boxes |
| Marqo/nsfw-image-detection-384 | No, whole-image | Proprietary, 184,000 images, includes Rule 34 and AI-generated | Can't draw boxes |
| [EraX-NSFW](https://huggingface.co/erax-ai/EraX-NSFW-V1.0) (YOLO11m) | Yes | "private datasets collected from the Internet", ~32k images | Same provenance concern as NudeNet, less documented |
| Open-vocabulary detectors (OWLv2, Grounding DINO) | Yes, from a text prompt | General web-scale data, no NSFW-specific training | Not tested for this. Their data has its own consent issues, and I have no evidence they reliably find these body parts |

One survey line sums it up: nudity detection is a field where there are no practically useful open datasets. I did not
find a detector with consented, documented data.

## 5. What was built instead

- **Faces**: Google's MediaPipe BlazeFace, vendored in `censor-printer/vendor/` (Apache-2.0), runs in the browser.
  The page also runs it over overlapping tiles because the short-range model misses small faces. It still misses
  turned, covered and tiny faces, so review the result.
- **Text**: Tesseract.
- **Body parts**: manual brush, box and full-width band.

## 6. Body regions from pose (built, unvalidated)

The "Find body regions" button uses Google's BlazePose (lite), vendored in `vendor/mediapipe/` (Apache-2.0). Its model card
documents the data: ~30K consented smartphone images plus ~85K fitness-pose images, evaluated across 14 geographic
subregions, and it outputs skeleton keypoints only. The card explicitly rules out identification and surveillance.
That is a much better provenance story than the scraped sets above, though the card does not say that *every* training
image was consented, only that 30K were. It never classifies nudity. The code turns shoulder, hip and knee points into
chest and hip/upper-thigh boxes, so clothed people get boxed too, and you erase the ones you don't want.

What was verified: box geometry on synthetic landmarks, and eight real photos of adults in swimwear (Wikimedia Commons,
supplied by the user): front, back and side-on standing poses, a four-person group, a beach shot, a runway shot and a
partly turned dancer. After tuning, each person got one chest box and one hips box; the group photo got four pairs
(including the man in the suit, who needs an Erase). Side-on bodies get narrower, less accurate boxes. Fixes made along
the way: whole-picture detection alone found nothing, so crops around detected faces are used; a first version produced up
to 8 overlapping boxes per person, so poses are now checked against the nearby face and de-duplicated to one per person.

Still unverified: accuracy beyond those eight photos, and photos where no face is found (small, turned-away or covered
heads): those only get a pose if the whole-picture pass finds one. It remains a single-person model, so expect misses in
crowds and when people are small or cropped. Treat it as a convenience that proposes boxes, not a safety net.

Full vs Lite (tested on the same eight photos): the Full BlazePose model gave nearly the same boxes (typical box overlap 0.8-0.95),
was about 16% slower, found nobody in the one photo of a partly turned dancer where Lite did, and added a doubtful second person on
the runway photo. It was not worth the extra 9 MB, so Lite stays and the Full file was removed.

## 7. Still open

- Try the pose button on a few real photos and decide whether it earns its place; if not, delete `vendor/mediapipe/pose_landmarker_lite.task`
  and the "Find body regions" row.
- Revisit NudeNet if its maintainer publishes the detector's training-data provenance and an audit.
