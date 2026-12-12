# Tape color references

The picker groups tape by brand and model. A plan keeps a specific width and color. A measured roll keeps its caliper reading separately and remembers the nominal variant it came from. The grid shows all the model's catalogued solid colors, plus clear vinyl for 471. A slash identifies a color restricted to another supported width.

The swatches are 8-bit sRGB estimates. They use the median red, green and blue values of a clean patch in each reference. The roll takes the same color as its base, then shows the effect of surface texture and light. The checkerboard denotes transparency. A single layer of clear vinyl lets the background show through while a stack of layers looks pale.

These references cover the models and common widths in [the selector](../src/lib/tapeCatalogue.ts). Local inventory, custom slits, metallic finishes, patterns and historical sizes can vary. Use the label and the physical roll to confirm color and width. Lighting, photo exposure, screen calibration and fluorescent pigments can all affect the match.

## Cloth

- **Pro Tapes Pro Gaff** has 21 entries. Twenty use the central 60% of each [fabric swatch](https://www.protapes.com/pro-gaff-tape/). For Dark Grey, the [product photos](https://www.protapes.com/products/pro-gaff-tape-premium-professional-grade-gaffer-tape) show the same strip area in Black, Dark Grey and Grey. Interpolating their brightness between the sampled Black and Grey chips gives `#505050` for Dark Grey.
- **Pro Tapes Pro Spike** uses 19 [individual roll photographs](https://www.protapes.com/products/pro-spike-matte-cloth-gaffers-tape) and the [model sheet](https://www.protapes.com/wp-content/uploads/2022/12/Pro-Spike.pdf). The sample is a 24 × 10 pixel patch at (338, 846) on the exposed strip of each 1024-pixel image. Color names shared with Pro Gaff have their own values.
- **Shurtape P-665** uses Gray and White chips from the [P-665 sheet](https://shop.cfg.rentals/wp-content/uploads/2021/10/P-665TechnicalDataSheet.pdf). [P-665W](https://www.shurtape.com/wp-content/uploads/imported-files/20250904133455_t3dnkauufiw97m0vogkp.pdf) is a separate model.
- **3M Heavy Duty Duct Tape 3939** uses `#A8AAB0` sampled from the exposed silver backing in [A&M's catalogue, page 10](https://irp.cdn-website.com/5528389f/files/uploaded/AMI-3M-Tape-REV.pdf#page=10). See [3M's ordering table](https://multimedia.3m.com/mws/media/2196361O/iatd-masking-and-duct-product-catalog.pdf#page=26) and [construction sheet](https://multimedia.3m.com/mws/media/2366318O/3m-heavy-duty-duct-tape-3939.pdf) for the widths and film over woven scrim. The preview emphasizes the mesh spacing so it remains visible at screen size.

## Floor marking and drawing

- **3M Vinyl 471** uses nine [printed color chips](https://content.syndigo.com/asset/40636295-599d-4043-af4b-d127862c15ff/original.pdf) and a simulated [transparent variant](https://www.3m.com/3M/en_US/p/dc/v000212194/). Brown, Purple and Transparent are offered at 2 in in the picker. See the [ordering guide](https://multimedia.3m.com/mws/media/1934248O/m1-applicator-free-goods-promotion.pdf#page=2) and [technical sheet](https://multimedia.3m.com/mws/media/2366211O/3m-vinyl-tape-471.pdf).
- **Brady ToughStripe B-514** uses ten solid samples from [Brady's area marking catalogue, page 9](https://d37iyw84027v1q.cloudfront.net/Common/Area_Marking_Catalogue_Europe_English.pdf#page=9).
- **Mighty Line Solid Color** uses ten samples, including Maroon, from the [floor tape catalogue, page 4](https://wwcannon.com/wp-content/uploads/2025/02/Mighty-Line-Floor-Tape-Catalog-compressed.pdf#page=4). The [solid range](https://mightylinetape.com/collections/industrial-safety-floor-tape-solid) has a much thicker backing at 50 mil (1.27 mm).
- **Chartpak Graphic Art Tape** combines six opaque colors from [the matte and gloss ranges, pages 27–28](https://assets.unilogcorp.com/187/ITEM/DOC/MACO_102411817_Catalog.pdf#page=27). Each color has one representative preview across both finishes.

## Single colors

- **3M ScotchBlue Original 2090** uses `#4E8DD0` from a 9 × 26 pixel area at (568, 920) on the exposed tape in [3M's painter's tape catalogue, page 6](https://assets.paintsupply.com/wp-content/uploads/2024/01/Tape-Catalog-3M-021200720673-140639-72.pdf#page=6), rendered at 850 × 1100. See the [2090 sheet](https://multimedia.3m.com/mws/media/1684753O/scotch-painters-tape-2090-tech-data-sheet.pdf) for backing thickness.
- **FrogTape Multi-Surface** uses `#79BD44` from the green foreground in the [manufacturer's product photograph](https://www.frogtape.com/products/multi-surface-painters-tape).
- **3M Scotch Super 33+** uses `#242223` from a 56 × 32 pixel patch at (404, 302) on the roll in [the product sheet, page 2](https://s3.us-east-2.amazonaws.com/mid-city.com/resources/Scotch_33_SUPER_3_4X66_Specification_Sheet.pdf#page=2), rendered at 850 × 1100.
- **Unbranded general-purpose masking tape** retains the original generic tan estimate.

[Palette values](../src/lib/tapeInks.ts) are stored locally. The picker and the 3D view work offline.
