//! Tests for the money streams.
//!
//! Each call's ordinary use, each refusal, a caller who may not, each limit
//! exactly on it and one on each side, test XLM that adds up to the last
//! unit, a wallet's two lists (what a full one lets go, and that nobody else
//! reaches a wallet's sent list), and how long each record stays alive. A
//! registered asset contract stands in for the test money, and time moves with
//! `set_timestamp`. No test reaches a network or reads a file.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    IntoVal,
};

/// The second every test starts at.
const START: u64 = 1_800_000_000;
/// One test XLM, in its smallest unit.
const XLM: i128 = 10_000_000;
const MINUTE: u64 = 60;
const HOUR: u64 = 60 * MINUTE;
const DAY: u64 = 24 * HOUR;

/// A published stream contract on stand-in test money, with every signature
/// mocked unless a test says otherwise.
struct Setup {
    e: Env,
    id: Address,
    streams: MoneyStreamClient<'static>,
    money: Address,
}

impl Setup {
    fn new() -> Setup {
        let e = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        e.ledger().set_timestamp(START);
        let money = e
            .register_stellar_asset_contract_v2(Address::generate(&e))
            .address();
        // Registered first: a constructor that asked for a signature would fail here, as at publish.
        let id = e.register(MoneyStream, MoneyStreamArgs::__constructor(&money));
        e.mock_all_auths();
        let streams = MoneyStreamClient::new(&e, &id);
        Setup {
            e,
            id,
            streams,
            money,
        }
    }

    /// A new wallet that holds `units` of test money.
    fn wallet(&self, units: i128) -> Address {
        let who = Address::generate(&self.e);
        if units > 0 {
            StellarAssetClient::new(&self.e, &self.money).mint(&who, &units);
        }
        who
    }

    /// How much test money `who` holds.
    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.money).balance(who)
    }

    /// How much test money the stream contract holds for all its streams.
    fn held(&self) -> i128 {
        self.balance(&self.id)
    }

    /// Moves the network's clock to `seconds` after the start.
    fn at(&self, seconds: u64) {
        self.e.ledger().set_timestamp(START + seconds);
    }

    /// A stream of `total` over `seconds` between two new wallets; the sender holds exactly the total.
    fn stream(&self, total: i128, seconds: u64) -> (Address, Address, u32) {
        let sender = self.wallet(total);
        let receiver = self.wallet(0);
        let number = self.streams.open(&sender, &receiver, &total, &seconds);
        (sender, receiver, number)
    }

    /// The numbers in the list of streams `wallet` sent, oldest first.
    fn sent_by(&self, wallet: &Address) -> std::vec::Vec<u32> {
        let lists = self.streams.streams_of(wallet);
        lists.sent.iter().map(|stream| stream.number).collect()
    }

    /// The numbers in the list of streams `wallet` receives, oldest first.
    fn received_by(&self, wallet: &Address) -> std::vec::Vec<u32> {
        let lists = self.streams.streams_of(wallet);
        lists.received.iter().map(|stream| stream.number).collect()
    }

    /// One call of the stream contract with no inner call, as a wallet would sign it.
    fn call<'a>(&'a self, name: &'a str, number: u32) -> MockAuthInvoke<'a> {
        MockAuthInvoke {
            contract: &self.id,
            fn_name: name,
            args: (number,).into_val(&self.e),
            sub_invokes: &[],
        }
    }
}

/* ------------------------------------------------------------------------ */
/* Opening a stream                                                         */
/* ------------------------------------------------------------------------ */

#[test]
fn opening_a_stream_moves_its_total_into_the_contract_and_lists_it_for_both_wallets() {
    let s = Setup::new();
    let sender = s.wallet(100 * XLM);
    let receiver = s.wallet(0);
    assert_eq!(s.streams.stream_count(), 0);

    let number = s.streams.open(&sender, &receiver, &(30 * XLM), &HOUR);

    assert_eq!(number, 1);
    assert_eq!(s.streams.stream_count(), 1);
    assert_eq!(s.balance(&sender), 70 * XLM);
    assert_eq!(s.held(), 30 * XLM);
    assert_eq!(s.balance(&receiver), 0);
    let opened = Stream {
        number: 1,
        sender: sender.clone(),
        receiver: receiver.clone(),
        total: 30 * XLM,
        started: START,
        seconds: HOUR,
        taken: 0,
        stopped: false,
        returned: 0,
    };
    assert_eq!(s.streams.stream(&1), opened);
    // The sender lists it as sent, the receiver as received, and neither the other way round.
    let senders = s.streams.streams_of(&sender);
    assert_eq!(senders.sent.len(), 1);
    assert_eq!(senders.sent.get(0).unwrap(), opened);
    assert_eq!(senders.received.len(), 0);
    let receivers = s.streams.streams_of(&receiver);
    assert_eq!(receivers.received.len(), 1);
    assert_eq!(receivers.received.get(0).unwrap(), opened);
    assert_eq!(receivers.sent.len(), 0);
}

#[test]
fn an_open_whose_money_move_fails_leaves_no_stream_behind() {
    // Stand-in money whose issuer may freeze a wallet's holding: the wallet still holds it, but it cannot move.
    let e = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    e.ledger().set_timestamp(START);
    let asset = e.register_stellar_asset_contract_v2(Address::generate(&e));
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    let money = asset.address();
    let id = e.register(MoneyStream, MoneyStreamArgs::__constructor(&money));
    e.mock_all_auths();
    let streams = MoneyStreamClient::new(&e, &id);
    let sender = Address::generate(&e);
    let receiver = Address::generate(&e);
    StellarAssetClient::new(&e, &money).mint(&sender, &(5 * XLM));
    StellarAssetClient::new(&e, &money).set_authorized(&sender, &false);
    let held = |who: &Address| TokenClient::new(&e, &money).balance(who);
    assert_eq!(held(&sender), 5 * XLM);

    // The contract's own checks pass, then the money refuses the move: the whole call is undone.
    // A stream left behind without its total would later be paid from other streams' test XLM.
    assert!(streams.try_open(&sender, &receiver, &XLM, &HOUR).is_err());
    assert_eq!(streams.stream_count(), 0);
    assert_eq!(streams.try_stream(&1), Err(Ok(Error::NoSuchStream)));
    for wallet in [&sender, &receiver] {
        let lists = streams.streams_of(wallet);
        assert_eq!((lists.sent.len(), lists.received.len()), (0, 0));
    }
    assert_eq!(held(&id), 0);
    assert_eq!(held(&sender), 5 * XLM);
}

#[test]
fn each_stream_gets_the_next_number() {
    let s = Setup::new();
    let (_, _, first) = s.stream(XLM, MINUTE);
    let (_, _, second) = s.stream(XLM, MINUTE);
    assert_eq!((first, second), (1, 2));
    assert_eq!(s.streams.stream_count(), 2);
}

#[test]
fn a_total_of_zero_or_less_is_refused_and_the_smallest_total_is_one_unit() {
    let s = Setup::new();
    let sender = s.wallet(10);
    let receiver = s.wallet(0);
    assert_eq!(
        s.streams.try_open(&sender, &receiver, &-1, &MINUTE),
        Err(Ok(Error::TotalNotPositive))
    );
    assert_eq!(
        s.streams.try_open(&sender, &receiver, &0, &MINUTE),
        Err(Ok(Error::TotalNotPositive))
    );
    assert_eq!(s.streams.stream_count(), 0);
    assert_eq!(s.streams.open(&sender, &receiver, &1, &MINUTE), 1);
    assert_eq!(s.streams.open(&sender, &receiver, &2, &MINUTE), 2);
    assert_eq!(s.held(), 3);
}

#[test]
fn a_stream_lasts_from_one_second_to_ninety_days() {
    let s = Setup::new();
    let sender = s.wallet(10 * XLM);
    let receiver = s.wallet(0);
    assert_eq!(LONGEST_SECONDS, 90 * DAY);
    assert_eq!(
        s.streams.try_open(&sender, &receiver, &XLM, &0),
        Err(Ok(Error::LengthOutOfRange))
    );
    assert_eq!(s.streams.open(&sender, &receiver, &XLM, &1), 1);
    assert_eq!(s.streams.open(&sender, &receiver, &XLM, &2), 2);
    assert_eq!(
        s.streams
            .open(&sender, &receiver, &XLM, &(LONGEST_SECONDS - 1)),
        3
    );
    assert_eq!(
        s.streams.open(&sender, &receiver, &XLM, &LONGEST_SECONDS),
        4
    );
    assert_eq!(
        s.streams
            .try_open(&sender, &receiver, &XLM, &(LONGEST_SECONDS + 1)),
        Err(Ok(Error::LengthOutOfRange))
    );
    assert_eq!(s.streams.stream_count(), 4);
    assert_eq!(s.held(), 4 * XLM);
}

#[test]
fn a_stream_to_the_senders_own_wallet_is_refused() {
    let s = Setup::new();
    let sender = s.wallet(XLM);
    assert_eq!(
        s.streams.try_open(&sender, &sender, &XLM, &MINUTE),
        Err(Ok(Error::ReceiverIsSender))
    );
    assert_eq!(s.balance(&sender), XLM);
    assert_eq!(s.streams.stream_count(), 0);
}

#[test]
fn a_sender_opens_a_stream_of_all_they_hold_but_not_of_one_unit_more() {
    let s = Setup::new();
    let sender = s.wallet(5 * XLM);
    let receiver = s.wallet(0);
    assert_eq!(
        s.streams
            .try_open(&sender, &receiver, &(5 * XLM + 1), &MINUTE),
        Err(Ok(Error::NotEnoughTestMoney))
    );
    assert_eq!(s.balance(&sender), 5 * XLM);
    assert_eq!(s.streams.stream_count(), 0);
    // One unit less than all they hold, then exactly the unit that is left.
    s.streams.open(&sender, &receiver, &(5 * XLM - 1), &MINUTE);
    s.streams.open(&sender, &receiver, &1, &MINUTE);
    assert_eq!(s.balance(&sender), 0);
    assert_eq!(s.held(), 5 * XLM);
    assert_eq!(
        s.streams.try_open(&sender, &receiver, &1, &MINUTE),
        Err(Ok(Error::NotEnoughTestMoney))
    );
}

#[test]
fn only_the_senders_own_signature_opens_a_stream() {
    let s = Setup::new();
    let sender = s.wallet(5 * XLM);
    let receiver = s.wallet(0);
    let total = 2 * XLM;
    // What the sender's wallet signs: the open, and inside it the move of the total into the contract.
    let moving = [MockAuthInvoke {
        contract: &s.money,
        fn_name: "transfer",
        args: (&sender, &s.id, &total).into_val(&s.e),
        sub_invokes: &[],
    }];
    let opening = MockAuthInvoke {
        contract: &s.id,
        fn_name: "open",
        args: (&sender, &receiver, &total, &HOUR).into_val(&s.e),
        sub_invokes: &moving,
    };

    // Nobody signed, then the receiver signed in the sender's place: nothing opens and nothing moves.
    assert!(s
        .streams
        .mock_auths(&[])
        .try_open(&sender, &receiver, &total, &HOUR)
        .is_err());
    let by_receiver = [MockAuth {
        address: &receiver,
        invoke: &opening,
    }];
    assert!(s
        .streams
        .mock_auths(&by_receiver)
        .try_open(&sender, &receiver, &total, &HOUR)
        .is_err());
    assert_eq!(s.streams.stream_count(), 0);
    assert_eq!(s.balance(&sender), 5 * XLM);

    // The sender's one signature is enough: no second signature is ever needed.
    let by_sender = [MockAuth {
        address: &sender,
        invoke: &opening,
    }];
    assert_eq!(
        s.streams
            .mock_auths(&by_sender)
            .open(&sender, &receiver, &total, &HOUR),
        1
    );
    assert_eq!(s.balance(&sender), 3 * XLM);
    assert_eq!(s.held(), total);
}

/* ------------------------------------------------------------------------ */
/* Taking what has unlocked                                                 */
/* ------------------------------------------------------------------------ */

#[test]
fn a_stream_unlocks_evenly_and_the_receiver_takes_what_is_ready() {
    let s = Setup::new();
    let (sender, receiver, number) = s.stream(60 * XLM, HOUR);

    s.at(15 * MINUTE);
    assert_eq!(s.streams.take(&number), 15 * XLM);
    assert_eq!(s.balance(&receiver), 15 * XLM);
    assert_eq!(s.held(), 45 * XLM);
    assert_eq!(s.streams.stream(&number).taken, 15 * XLM);

    // One second later, one second's worth is ready: a sixtieth of a test XLM.
    s.at(15 * MINUTE + 1);
    assert_eq!(s.streams.take(&number), XLM / 60);

    s.at(45 * MINUTE);
    assert_eq!(s.streams.take(&number), 30 * XLM - XLM / 60);
    assert_eq!(s.balance(&receiver), 45 * XLM);
    assert_eq!(s.balance(&sender), 0);
}

#[test]
fn nothing_is_ready_in_the_opening_second_or_right_after_a_take() {
    let s = Setup::new();
    let (_, receiver, number) = s.stream(60 * XLM, HOUR);
    assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
    s.at(1);
    assert_eq!(s.streams.take(&number), XLM / 60);
    assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
    assert_eq!(s.balance(&receiver), XLM / 60);
}

#[test]
fn a_take_rounds_down_and_the_last_take_empties_the_stream_exactly() {
    let s = Setup::new();
    // Ten units over three seconds: 3.33 a second, so each take rounds down.
    let (_, receiver, number) = s.stream(10, 3);
    s.at(1);
    assert_eq!(s.streams.take(&number), 3);
    s.at(2);
    assert_eq!(s.streams.take(&number), 3);
    assert_eq!(s.held(), 4);
    s.at(3);
    assert_eq!(s.streams.take(&number), 4);
    assert_eq!(s.balance(&receiver), 10);
    assert_eq!(s.held(), 0);
    assert_eq!(s.streams.stream(&number).taken, 10);
}

#[test]
fn a_total_smaller_than_the_length_unlocks_in_whole_units_and_still_adds_up() {
    let s = Setup::new();
    // Two units over a minute: nothing for 29 seconds, one unit from second 30, both at the end.
    let (_, receiver, number) = s.stream(2, MINUTE);
    s.at(29);
    assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
    s.at(30);
    assert_eq!(s.streams.take(&number), 1);
    s.at(59);
    assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
    s.at(MINUTE);
    assert_eq!(s.streams.take(&number), 1);
    assert_eq!(s.balance(&receiver), 2);
    assert_eq!(s.held(), 0);
}

#[test]
fn the_whole_total_is_ready_exactly_at_the_end_and_no_more_after_it() {
    let total = 7 * XLM + 3;
    // One second before the end, on the end, one second after it, and long after it.
    for when in [HOUR - 1, HOUR, HOUR + 1, 400 * DAY] {
        let ready = if when < HOUR {
            total * (when as i128) / (HOUR as i128)
        } else {
            total
        };
        let s = Setup::new();
        let (_, receiver, number) = s.stream(total, HOUR);
        s.at(when);
        assert_eq!(
            s.streams.take(&number),
            ready,
            "taken {when} seconds after the start"
        );
        assert_eq!(s.held(), total - ready);
        // A year later the rest is ready, and never more than the total.
        s.at(when + 365 * DAY);
        if ready == total {
            assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
        } else {
            assert_eq!(s.streams.take(&number), total - ready);
        }
        assert_eq!(s.balance(&receiver), total);
        assert_eq!(s.held(), 0);
    }
}

#[test]
fn only_the_receivers_own_signature_takes() {
    let s = Setup::new();
    let (sender, receiver, number) = s.stream(60 * XLM, HOUR);
    let stranger = s.wallet(0);
    s.at(30 * MINUTE);
    let taking = s.call("take", number);

    assert!(s.streams.mock_auths(&[]).try_take(&number).is_err());
    for other in [&sender, &stranger] {
        let by_other = [MockAuth {
            address: other,
            invoke: &taking,
        }];
        assert!(s.streams.mock_auths(&by_other).try_take(&number).is_err());
    }
    assert_eq!(s.balance(&receiver), 0);
    assert_eq!(s.held(), 60 * XLM);

    let by_receiver = [MockAuth {
        address: &receiver,
        invoke: &taking,
    }];
    assert_eq!(s.streams.mock_auths(&by_receiver).take(&number), 30 * XLM);
    assert_eq!(s.balance(&receiver), 30 * XLM);
}

#[test]
fn a_take_or_a_stop_of_a_number_no_stream_has_is_refused() {
    let s = Setup::new();
    s.stream(XLM, HOUR);
    s.at(MINUTE);
    for number in [0, 2, u32::MAX] {
        assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NoSuchStream)));
        assert_eq!(s.streams.try_stop(&number), Err(Ok(Error::NoSuchStream)));
        assert_eq!(s.streams.try_stream(&number), Err(Ok(Error::NoSuchStream)));
    }
    assert_eq!(s.streams.take(&1), XLM / 60);
}

/* ------------------------------------------------------------------------ */
/* Stopping a stream                                                        */
/* ------------------------------------------------------------------------ */

#[test]
fn a_stop_leaves_what_has_unlocked_for_the_receiver_and_returns_the_rest_to_the_sender() {
    let s = Setup::new();
    let (sender, receiver, number) = s.stream(60 * XLM, HOUR);

    s.at(20 * MINUTE);
    assert_eq!(s.streams.stop(&number), 40 * XLM);
    assert_eq!(s.balance(&sender), 40 * XLM);
    assert_eq!(s.held(), 20 * XLM);
    let stopped = s.streams.stream(&number);
    assert!(stopped.stopped);
    assert_eq!(stopped.returned, 40 * XLM);
    assert_eq!(stopped.taken, 0);

    // Time goes on, but a stopped stream unlocks nothing more.
    s.at(2 * HOUR);
    assert_eq!(s.streams.take(&number), 20 * XLM);
    assert_eq!(s.balance(&receiver), 20 * XLM);
    assert_eq!(s.held(), 0);
    assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
}

#[test]
fn a_stop_after_some_takes_adds_up_to_the_last_unit() {
    let s = Setup::new();
    // An awkward total and awkward seconds, so every sum rounds.
    let total = 1_000_000_007;
    let (sender, receiver, number) = s.stream(total, DAY);

    s.at(12_345);
    let first = s.streams.take(&number);
    assert_eq!(first, total * 12_345 / 86_400);
    s.at(50_001);
    let back = s.streams.stop(&number);
    let kept = total * 50_001 / 86_400;
    assert_eq!(back, total - kept);
    s.at(DAY);
    let last = s.streams.take(&number);
    assert_eq!(last, kept - first);

    assert_eq!(s.balance(&receiver), first + last);
    assert_eq!(s.balance(&sender), back);
    assert_eq!(s.balance(&receiver) + s.balance(&sender), total);
    assert_eq!(s.held(), 0);
    let ended = s.streams.stream(&number);
    assert_eq!(ended.taken + ended.returned, ended.total);
}

#[test]
fn a_stop_in_the_opening_second_returns_everything() {
    let s = Setup::new();
    let (sender, _, number) = s.stream(9 * XLM, HOUR);
    assert_eq!(s.streams.stop(&number), 9 * XLM);
    assert_eq!(s.balance(&sender), 9 * XLM);
    assert_eq!(s.held(), 0);
    s.at(HOUR);
    assert_eq!(s.streams.try_take(&number), Err(Ok(Error::NothingReady)));
}

#[test]
fn a_stream_stops_until_its_last_second_and_not_once_its_length_has_passed() {
    let total = 3_600 * XLM;
    // One second before the end, the last second's worth still returns.
    let s = Setup::new();
    let (sender, _, number) = s.stream(total, HOUR);
    s.at(HOUR - 1);
    assert_eq!(s.streams.stop(&number), XLM);
    assert_eq!(s.balance(&sender), XLM);

    for when in [HOUR, HOUR + 1] {
        let s = Setup::new();
        let (sender, receiver, number) = s.stream(total, HOUR);
        s.at(when);
        assert_eq!(
            s.streams.try_stop(&number),
            Err(Ok(Error::StreamIsOver)),
            "{when} seconds after the start"
        );
        assert_eq!(s.balance(&sender), 0);
        assert!(!s.streams.stream(&number).stopped);
        assert_eq!(s.streams.take(&number), total);
        assert_eq!(s.balance(&receiver), total);
    }
}

#[test]
fn a_stream_stops_only_once() {
    let s = Setup::new();
    let (sender, _, number) = s.stream(60 * XLM, HOUR);
    s.at(30 * MINUTE);
    assert_eq!(s.streams.stop(&number), 30 * XLM);
    s.at(31 * MINUTE);
    assert_eq!(s.streams.try_stop(&number), Err(Ok(Error::AlreadyStopped)));
    assert_eq!(s.balance(&sender), 30 * XLM);
    assert_eq!(s.held(), 30 * XLM);
}

#[test]
fn only_the_senders_own_signature_stops() {
    let s = Setup::new();
    let (sender, receiver, number) = s.stream(60 * XLM, HOUR);
    let stranger = s.wallet(0);
    s.at(30 * MINUTE);
    let stopping = s.call("stop", number);

    assert!(s.streams.mock_auths(&[]).try_stop(&number).is_err());
    for other in [&receiver, &stranger] {
        let by_other = [MockAuth {
            address: other,
            invoke: &stopping,
        }];
        assert!(s.streams.mock_auths(&by_other).try_stop(&number).is_err());
    }
    assert!(!s.streams.stream(&number).stopped);
    assert_eq!(s.held(), 60 * XLM);

    let by_sender = [MockAuth {
        address: &sender,
        invoke: &stopping,
    }];
    assert_eq!(s.streams.mock_auths(&by_sender).stop(&number), 30 * XLM);
    assert_eq!(s.balance(&sender), 30 * XLM);
}

/* ------------------------------------------------------------------------ */
/* Many streams, large totals and each wallet's list                        */
/* ------------------------------------------------------------------------ */

#[test]
fn each_stream_pays_only_from_its_own_total() {
    let s = Setup::new();
    let (first_sender, first_receiver, first) = s.stream(100 * XLM, HOUR);
    s.at(30 * MINUTE);
    let (second_sender, second_receiver, second) = s.stream(10 * XLM, HOUR);
    assert_eq!(s.held(), 110 * XLM);

    // An hour after the start the first stream has ended, and the second is half way.
    s.at(HOUR);
    assert_eq!(s.streams.take(&second), 5 * XLM);
    assert_eq!(s.streams.take(&first), 100 * XLM);
    assert_eq!(s.streams.try_take(&first), Err(Ok(Error::NothingReady)));
    assert_eq!(s.held(), 5 * XLM);
    assert_eq!(s.streams.stop(&second), 5 * XLM);
    assert_eq!(s.held(), 0);
    assert_eq!(s.balance(&first_receiver), 100 * XLM);
    assert_eq!(s.balance(&first_sender), 0);
    assert_eq!(s.balance(&second_receiver), 5 * XLM);
    assert_eq!(s.balance(&second_sender), 5 * XLM);
}

#[test]
fn the_unlocked_sum_matches_total_times_seconds_passed_over_length() {
    // The contract works the sum out in two parts; here it is checked against the plain sum.
    let s = Setup::new();
    let cases: [(i128, u64); 6] = [
        (1, 7),
        (999_999_999, 13),
        (123_456_789_012, 86_399),
        (7 * XLM, HOUR),
        (5, LONGEST_SECONDS),
        (XLM, 1),
    ];
    for (total, seconds) in cases {
        for passed in [
            0,
            1,
            seconds / 3,
            seconds / 2,
            seconds - 1,
            seconds,
            seconds + 5,
        ] {
            let stream = Stream {
                number: 1,
                sender: Address::generate(&s.e),
                receiver: Address::generate(&s.e),
                total,
                started: START,
                seconds,
                taken: 0,
                stopped: false,
                returned: 0,
            };
            let plain = total * (passed.min(seconds) as i128) / (seconds as i128);
            assert_eq!(
                unlocked(&stream, START + passed),
                plain,
                "{total} over {seconds}, {passed} passed"
            );
        }
    }
}

#[test]
fn the_largest_totals_unlock_without_overflow() {
    // The most test money one wallet can hold, over the longest stream.
    let s = Setup::new();
    let total = i128::from(i64::MAX);
    let (sender, receiver, number) = s.stream(total, LONGEST_SECONDS);
    s.at(LONGEST_SECONDS / 2);
    let half = s.streams.take(&number);
    assert_eq!(half, total / 2);
    s.at(LONGEST_SECONDS - 1);
    let back = s.streams.stop(&number);
    s.at(LONGEST_SECONDS);
    let rest = s.streams.take(&number);
    assert_eq!(half + rest + back, total);
    assert_eq!(s.balance(&receiver) + s.balance(&sender), total);
    assert_eq!(s.held(), 0);

    // The sum itself holds for the largest number there is.
    let mut largest = s.streams.stream(&number);
    largest.total = i128::MAX;
    largest.stopped = false;
    largest.returned = 0;
    assert_eq!(
        unlocked(&largest, START + LONGEST_SECONDS / 2),
        i128::MAX / 2
    );
    assert_eq!(unlocked(&largest, START + LONGEST_SECONDS), i128::MAX);
}

/* ------------------------------------------------------------------------ */
/* A wallet's two lists                                                     */
/* ------------------------------------------------------------------------ */

/// The numbers from `first` to `last`, as a list reads them.
fn from_to(first: u32, last: u32) -> std::vec::Vec<u32> {
    (first..=last).collect()
}

#[test]
fn a_wallets_streams_come_in_two_lists_oldest_first_with_the_networks_time() {
    let s = Setup::new();
    let ada = s.wallet(10 * XLM);
    let ben = s.wallet(10 * XLM);
    let cem = s.wallet(0);
    s.streams.open(&ada, &ben, &XLM, &HOUR);
    s.at(5);
    s.streams.open(&ben, &ada, &(2 * XLM), &DAY);
    s.at(9);
    s.streams.open(&ada, &cem, &(3 * XLM), &MINUTE);

    s.at(77);
    let adas = s.streams.streams_of(&ada);
    assert_eq!(adas.now, START + 77);
    let read = |streams: &Vec<Stream>| -> std::vec::Vec<(u32, i128, u64)> {
        streams
            .iter()
            .map(|stream| (stream.number, stream.total, stream.started))
            .collect()
    };
    assert_eq!(read(&adas.sent), [(1, XLM, START), (3, 3 * XLM, START + 9)]);
    assert_eq!(read(&adas.received), [(2, 2 * XLM, START + 5)]);
    assert_eq!((s.sent_by(&ben), s.received_by(&ben)), (from_to(2, 2), from_to(1, 1)));
    assert_eq!((s.sent_by(&cem).len(), s.received_by(&cem)), (0, from_to(3, 3)));

    // A wallet with no stream has two empty lists, never a refusal.
    let nobody = s.wallet(0);
    let empty = s.streams.streams_of(&nobody);
    assert_eq!((empty.sent.len(), empty.received.len()), (0, 0));
    assert_eq!(empty.now, START + 77);
}

#[test]
fn each_list_holds_twenty_and_a_stream_that_leaves_one_still_works_by_its_number() {
    let s = Setup::new();
    let sender = s.wallet(100 * XLM);
    let receiver = s.wallet(0);
    for _ in 1..MOST_LISTED {
        s.streams.open(&sender, &receiver, &XLM, &LONGEST_SECONDS);
    }
    assert_eq!(s.sent_by(&sender), from_to(1, 19));
    assert_eq!(s.received_by(&receiver), from_to(1, 19));
    s.streams.open(&sender, &receiver, &XLM, &LONGEST_SECONDS);
    assert_eq!(s.sent_by(&sender), from_to(1, 20));
    assert_eq!(s.received_by(&receiver), from_to(1, 20));

    // All twenty still run, so each wallet can still act on every one: the twenty-first lets the oldest go.
    s.at(MINUTE);
    s.streams.open(&sender, &receiver, &XLM, &LONGEST_SECONDS);
    assert_eq!(s.sent_by(&sender), from_to(2, 21));
    assert_eq!(s.received_by(&receiver), from_to(2, 21));
    assert_eq!(s.streams.stream_count(), 21);

    // Stream 1 left the two lists and nothing else: it still pays its receiver and stops for its sender.
    s.at(LONGEST_SECONDS / 2);
    assert_eq!(s.streams.take(&1), XLM / 2);
    assert_eq!(s.streams.stop(&1), XLM / 2);
    assert_eq!(s.balance(&receiver), XLM / 2);
    assert_eq!(s.streams.stream(&1).returned, XLM / 2);
}

#[test]
fn a_full_sent_list_first_lets_go_of_a_stream_its_sender_can_no_longer_stop() {
    let s = Setup::new();
    let sender = s.wallet(100 * XLM);
    let open = |seconds: u64| s.streams.open(&sender, &s.wallet(0), &XLM, &seconds);
    // Streams 1 and 2 run for 90 days, stream 3 for one minute, streams 4 to 20 for 90 days.
    open(LONGEST_SECONDS);
    open(LONGEST_SECONDS);
    open(MINUTE);
    for _ in 3..MOST_LISTED {
        open(LONGEST_SECONDS);
    }
    assert_eq!(s.sent_by(&sender), from_to(1, 20));

    // One second before stream 3 ends, its sender may still stop it: the oldest of all goes.
    s.at(MINUTE - 1);
    open(LONGEST_SECONDS);
    assert_eq!(s.sent_by(&sender), from_to(2, 21));

    // Exactly at its end stream 3 can no longer be stopped: it goes, and the older stream 2 stays.
    s.at(MINUTE);
    open(LONGEST_SECONDS);
    let mut expected = from_to(4, 22);
    expected.insert(0, 2);
    assert_eq!(s.sent_by(&sender), expected);

    // A stopped stream goes next, wherever it stands in the list.
    s.streams.stop(&9);
    open(LONGEST_SECONDS);
    expected.retain(|number| *number != 9);
    expected.push(23);
    assert_eq!(s.sent_by(&sender), expected);
    assert_eq!(s.sent_by(&sender).len(), 20);
}

#[test]
fn a_full_received_list_first_lets_go_of_a_stream_that_holds_nothing_more() {
    let s = Setup::new();
    let sender = s.wallet(100 * XLM);
    let receiver = s.wallet(0);
    let open = |total: i128, seconds: u64| s.streams.open(&sender, &receiver, &total, &seconds);
    // Streams 1 and 2 run for 90 days, stream 3 holds two units for two seconds, streams 4 to 20 run for 90 days.
    open(XLM, LONGEST_SECONDS);
    open(XLM, LONGEST_SECONDS);
    open(2, 2);
    for _ in 3..MOST_LISTED {
        open(XLM, LONGEST_SECONDS);
    }
    assert_eq!(s.received_by(&receiver), from_to(1, 20));

    // One of stream 3's two units is taken: it still holds one, so the oldest of all goes.
    s.at(1);
    assert_eq!(s.streams.take(&3), 1);
    open(XLM, LONGEST_SECONDS);
    assert_eq!(s.received_by(&receiver), from_to(2, 21));

    // Its last unit is taken: it holds nothing more, so it goes, and the older stream 2 stays.
    s.at(2);
    assert_eq!(s.streams.take(&3), 1);
    open(XLM, LONGEST_SECONDS);
    let mut expected = from_to(4, 22);
    expected.insert(0, 2);
    assert_eq!(s.received_by(&receiver), expected);

    // A stream that ended but is not taken yet still holds test XLM: it keeps its place, and the oldest goes.
    open(XLM, 1);
    assert_eq!(s.received_by(&receiver), from_to(4, 23));
    s.at(10);
    open(XLM, LONGEST_SECONDS);
    assert_eq!(s.received_by(&receiver), from_to(5, 24));
}

#[test]
fn only_a_wallets_own_opens_reach_its_sent_list() {
    let s = Setup::new();
    let (sender, receiver, number) = s.stream(60 * XLM, LONGEST_SECONDS);
    // A stranger opens twenty-one tiny streams to the sender and twenty-one to the receiver.
    let stranger = s.wallet(100);
    for _ in 0..=MOST_LISTED {
        s.streams.open(&stranger, &sender, &1, &LONGEST_SECONDS);
        s.streams.open(&stranger, &receiver, &1, &LONGEST_SECONDS);
    }

    // The sender still lists the stream they may stop: other wallets' streams only reach the received list.
    assert_eq!(s.sent_by(&sender), [number]);
    assert_eq!(s.received_by(&sender).len(), 20);

    // What others can still do: twenty running streams fill the receiver's list, and the oldest leaves it.
    assert!(!s.received_by(&receiver).contains(&number));
    assert_eq!(s.received_by(&receiver).len(), 20);
    // It left a list and nothing else: all its test XLM is there, and the receiver takes it by its number.
    s.at(LONGEST_SECONDS);
    assert_eq!(s.streams.take(&number), 60 * XLM);
    assert_eq!(s.balance(&receiver), 60 * XLM);
}

#[test]
fn streams_stopped_at_once_push_no_stream_that_holds_test_xlm_out_of_a_list() {
    let s = Setup::new();
    let (_, receiver, number) = s.stream(60 * XLM, LONGEST_SECONDS);
    // A stranger opens forty streams to the receiver and stops each at once, which returns every unit.
    let stranger = s.wallet(XLM);
    for _ in 0..(2 * MOST_LISTED) {
        let theirs = s.streams.open(&stranger, &receiver, &XLM, &LONGEST_SECONDS);
        assert_eq!(s.streams.stop(&theirs), XLM);
    }
    assert_eq!(s.balance(&stranger), XLM);

    // Each of those holds nothing more, so each new one took the place of an older one of them.
    let listed = s.received_by(&receiver);
    assert_eq!(listed.len(), 20);
    assert_eq!(listed[0], number);
    // The stranger's own sent list let go of its stopped streams too, and keeps its newest twenty.
    assert_eq!(s.sent_by(&stranger), from_to(number + 21, number + 40));
}

/* ------------------------------------------------------------------------ */
/* Records that stay alive                                                  */
/* ------------------------------------------------------------------------ */

/// How many ledgers a stored record still has to live.
fn alive(s: &Setup, key: &DataKey) -> u32 {
    s.e.as_contract(&s.id, || s.e.storage().persistent().get_ttl(key))
}

/// How many ledgers the contract's own record still has to live.
fn contract_alive(s: &Setup) -> u32 {
    s.e.as_contract(&s.id, || s.e.storage().instance().get_ttl())
}

/// Lets `ledgers` close without moving the clock.
fn ledgers_later(s: &Setup, ledgers: u32) {
    s.e.ledger()
        .with_mut(|ledger| ledger.sequence_number += ledgers);
}

#[test]
fn publishing_alone_keeps_the_contracts_own_record_alive() {
    let s = Setup::new();
    assert_eq!(KEEP_ALIVE, 120 * 17_280);
    assert_eq!(contract_alive(&s), KEEP_ALIVE);
}

#[test]
fn every_change_keeps_its_records_alive_for_one_hundred_and_twenty_days() {
    let s = Setup::new();
    let (sender, receiver, number) = s.stream(60 * XLM, HOUR);

    // After the open: the stream, the sender's sent list, the receiver's received list and the contract's own record.
    assert_eq!(alive(&s, &DataKey::Stream(number)), KEEP_ALIVE);
    assert_eq!(alive(&s, &DataKey::StreamsSentBy(sender.clone())), KEEP_ALIVE);
    assert_eq!(alive(&s, &DataKey::StreamsReceivedBy(receiver.clone())), KEEP_ALIVE);
    assert_eq!(contract_alive(&s), KEEP_ALIVE);

    // Five days of ledgers later the records have five days less; a take and a stop each top the stream up again.
    let five_days = 5 * DAY_IN_LEDGERS;
    ledgers_later(&s, five_days);
    s.at(20 * MINUTE);
    assert_eq!(alive(&s, &DataKey::Stream(number)), KEEP_ALIVE - five_days);
    assert_eq!(contract_alive(&s), KEEP_ALIVE - five_days);
    s.streams.take(&number);
    assert_eq!(alive(&s, &DataKey::Stream(number)), KEEP_ALIVE);
    assert_eq!(contract_alive(&s), KEEP_ALIVE);

    ledgers_later(&s, five_days);
    s.at(40 * MINUTE);
    s.streams.stop(&number);
    assert_eq!(alive(&s, &DataKey::Stream(number)), KEEP_ALIVE);
    assert_eq!(contract_alive(&s), KEEP_ALIVE);
}

#[test]
fn a_change_tops_a_record_up_once_a_day_of_its_lifetime_has_passed_and_not_before() {
    for (later, topped_up) in [
        // One ledger short of a day: nothing is topped up.
        (DAY_IN_LEDGERS - 1, KEEP_ALIVE - (DAY_IN_LEDGERS - 1)),
        // Exactly a day, and one ledger more: back to the full 120 days.
        (DAY_IN_LEDGERS, KEEP_ALIVE),
        (DAY_IN_LEDGERS + 1, KEEP_ALIVE),
    ] {
        let s = Setup::new();
        let sender = s.wallet(100 * XLM);
        let receiver = s.wallet(0);
        let number = s.streams.open(&sender, &receiver, &(60 * XLM), &HOUR);
        let sent = DataKey::StreamsSentBy(sender.clone());
        let received = DataKey::StreamsReceivedBy(receiver.clone());

        ledgers_later(&s, later);
        s.at(10 * MINUTE);
        s.streams.take(&number);
        assert_eq!(alive(&s, &DataKey::Stream(number)), topped_up, "{later} ledgers later");
        assert_eq!(contract_alive(&s), topped_up, "{later} ledgers later");

        // A take and a stop never touch a list, so neither depends on one: only an open tops a list up.
        s.at(20 * MINUTE);
        s.streams.stop(&number);
        assert_eq!(alive(&s, &sent), KEEP_ALIVE - later, "{later} ledgers later");
        assert_eq!(alive(&s, &received), KEEP_ALIVE - later, "{later} ledgers later");

        // The next open tops up the two lists it adds to, by the same rule.
        s.streams.open(&sender, &receiver, &XLM, &HOUR);
        assert_eq!(alive(&s, &sent), topped_up, "{later} ledgers later");
        assert_eq!(alive(&s, &received), topped_up, "{later} ledgers later");
    }
}
