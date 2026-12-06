; Abstract model of the policy, baseline and edited dispatch gates, and flag aggregation.
; All unsat checks ask Z3 for a counterexample to the stated property.
; The sat check models a harmless manifest with two ambiguous bin names;
; it does not call npm or model what npm does after dispatch.
(set-logic QF_LIA)

(define-fun low () Int 0)
(define-fun medium () Int 1)
(define-fun high () Int 2)
(define-fun unknown () Int 3)
(define-fun off () Int 0)
(define-fun moderate () Int 1)
(define-fun strict () Int 2)
(define-fun none () Int 0)

(declare-const level Int)
(declare-const policy Int)
(declare-const override Int)
(declare-const fail-on Int)
(declare-const yes Bool)
(declare-const confirmed Bool)
(declare-const root-action Bool)
(declare-const has-bins Bool)
(declare-const selected-bin Bool)
(declare-const dry-run Bool)
(assert (and (<= low level) (<= level unknown)))
(assert (and (<= off policy) (<= policy strict)))
; CLI choices only: none, medium, high.
(assert (and (<= none override) (<= override high)))
(assert (and (<= none fail-on) (<= fail-on high)))

(define-fun blocked () Bool
  (and (not (= policy off))
       (or (and (= level high) (not (= override high)))
           (and (= policy strict) (= level medium)
                (not (or (= override medium) (= override high)))))))
(define-fun auto-approved () Bool
  (and (not blocked) yes (= level low)))
(define-fun active-root () Bool
  (and root-action has-bins selected-bin (not blocked) (not dry-run)))
(define-fun baseline-delegates () Bool
  (and root-action has-bins (not blocked) (not dry-run)
       (or auto-approved confirmed)))
(define-fun prompts () Bool
  (and active-root (not auto-approved)))
(define-fun delegates () Bool
  (and active-root (or auto-approved confirmed)))
(define-fun fails-inspection ((threshold Int)) Bool
  (or (and (= threshold medium) (or (= level medium) (= level high)))
      (and (= threshold high) (= level high))))

(echo "CL1: no dispatch outside the root action, in dry-run, without a selected bin, or after a policy block (unsat)")
(push)
(assert (and delegates (or (not root-action) dry-run (not has-bins) (not selected-bin) blocked)))
(check-sat)
(pop)

(echo "CL2: dispatch requires confirmation unless --yes and low risk (unsat)")
(push)
(assert (and delegates (not confirmed) (not (and yes (= level low)))))
(check-sat)
(pop)

(echo "CL3: every interactive dispatch prompts, and no blocked action prompts (unsat)")
(push)
(assert (or (and delegates (not auto-approved) (not prompts))
            (and prompts blocked)))
(check-sat)
(pop)

(echo "P1: complete block table and auto-approval condition (unsat)")
(push)
(assert (or (not (= blocked
                    (or (and (= level high) (or (= policy moderate) (= policy strict)) (< override high))
                        (and (= level medium) (= policy strict) (= override none)))))
            (not (= auto-approved (and yes (= level low))))))
(check-sat)
(pop)

(echo "P2: fail-on sets nest, exclude unknown, and require exactly the documented levels (unsat)")
(push)
(assert (or (fails-inspection none)
            (and (fails-inspection high) (not (fails-inspection medium)))
            (and (= level unknown) (fails-inspection fail-on))
            (not (= (fails-inspection high) (= level high)))
            (not (= (fails-inspection medium) (or (= level medium) (= level high))))))
(check-sat)
(pop)

(echo "CX-01 baseline: an ambiguous bin manifest can reach dispatch with no selected bin (sat)")
(push)
(assert (and root-action has-bins (not selected-bin) (not dry-run)
             (= level low) (= policy moderate) (= override none) yes (not confirmed)))
(push)
(assert baseline-delegates)
(check-sat)
(get-value (has-bins selected-bin auto-approved baseline-delegates))
(pop)
(echo "CX-01 edited: the same inputs cannot reach dispatch (unsat)")
(push)
(assert delegates)
(check-sat)
(pop)
(pop)

; Counts of emitted flags by severity. The source has 14 distinct flag sites,
; at most 4 high, 9 medium, and 3 low if each severity is counted independently.
; Typo is high OR medium; diff unavailable is medium OR low, never both.
(declare-const typo-high Int)
(declare-const typo-medium Int)
(declare-const diff-medium Int)
(declare-const diff-low Int)
(declare-const remaining-high Int)
(declare-const remaining-medium Int)
(declare-const remaining-low Int)
(assert (and (<= 0 typo-high) (<= 0 typo-medium) (<= (+ typo-high typo-medium) 1)))
(assert (and (<= 0 diff-medium) (<= 0 diff-low) (<= (+ diff-medium diff-low) 1)))
(assert (and (<= 0 remaining-high) (<= remaining-high 3)))
(assert (and (<= 0 remaining-medium) (<= remaining-medium 7)))
(assert (and (<= 0 remaining-low) (<= remaining-low 2)))
(define-fun high-count () Int (+ typo-high remaining-high))
(define-fun medium-count () Int (+ typo-medium diff-medium remaining-medium))
(define-fun low-count () Int (+ diff-low remaining-low))
(define-fun score () Int (+ (* 45 high-count) (* 20 medium-count) (* 5 low-count)))
(define-fun verdict () Int (ite (> high-count 0) high (ite (> medium-count 0) medium low)))

(echo "K1: verdict is max severity with low as identity; at most 14 flags and score <= 350 (unsat)")
(push)
(assert (or (= verdict unknown)
            (not (= (= verdict high) (> high-count 0)))
            (not (= (= verdict medium) (and (= high-count 0) (> medium-count 0))))
            (not (= (= verdict low) (and (= high-count 0) (= medium-count 0))))
            (> (+ high-count medium-count low-count) 14)
            (< score 0) (> score 350) (not (= (mod score 5) 0))))
(check-sat)
(pop)

(echo "K2: inspector-produced summaries cannot have an unavailable diff and native/bin file evidence (unsat above 330)")
(push)
; If a diff is unavailable, the native-file flag is absent; the only other
; non-typo high flags are deprecation and new/changed lifecycle scripts.
(assert (=> (> (+ diff-medium diff-low) 0) (<= remaining-high 2)))
(assert (> score 330))
(check-sat)
(pop)

(echo "K3: a high verdict can have a smaller score than a medium verdict (sat)")
(push)
(assert (and (= verdict medium) (> score 45)))
(check-sat)
(get-value (verdict score high-count medium-count low-count))
(pop)
